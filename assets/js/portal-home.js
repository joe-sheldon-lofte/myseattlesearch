(() => {
  const heading = document.querySelector('h1');
  const picker = document.querySelector('select');
  const status = document.querySelector('[role=status]');
  const retry = document.querySelector('button');
  let pending;

  function clear() {
    pending?.abort();
    heading.textContent = 'Welcome back';
    picker.replaceChildren();
    picker.parentElement.hidden = retry.hidden = true;
    status.textContent = 'Checking access…';
  }

  async function load(group) {
    clear();
    const { signal } = pending = new AbortController();
    try {
      const query = group ? '?' + new URLSearchParams({ group }) : '';
      const response = await fetch('/api/portal/home' + query, { signal, cache: 'no-store' });
      if (signal.aborted) return;
      if (response.status === 401 || (response.status === 404 && !group)) {
        location.replace('/welcome/');
        return;
      }
      if (response.status === 404) return load();
      if (!response.ok) throw new Error();
      const { data } = await response.json();
      if (signal.aborted) return;
      if (data.firstName) heading.textContent += ', ' + data.firstName;
      if (data.groups.length > 1) {
        picker.add(new Option('Select a group', ''));
        for (const item of data.groups) picker.add(new Option(item.label, item.id));
        picker.value = data.selected || '';
        picker.parentElement.hidden = false;
      }
      const current = data.groups.find(item => item.id === data.selected);
      status.textContent = current ? 'Viewing ' + current.label :
        data.groups.length ? 'Select a group to view it.' : 'No groups are linked to your account yet.';
    } catch {
      if (signal.aborted) return;
      clear();
      status.textContent = 'We couldn’t load your groups.';
      retry.hidden = false;
    }
  }

  picker.onchange = () => load(picker.value);
  retry.onclick = () => load();
  window.addEventListener('pagehide', clear);
  window.addEventListener('pageshow', () => load());
  document.addEventListener('visibilitychange', () => document.hidden ? clear() : load());
})();
