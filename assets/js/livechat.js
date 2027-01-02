/* File: assets/js/livechat.js */
(function() {
  const API_BASE = "https://campaigns.myseattlesearch.com";
  const WS_BASE = "wss://campaigns.myseattlesearch.com";

  let currentUser = null;
  let userGroups = [];
  let activeRoomKey = null;
  let socket = null;
  const renderedIds = new Set();

  const intakeView = document.getElementById("livechatIntake");
  const verifyView = document.getElementById("livechatVerify");
  const activeView = document.getElementById("livechatActive");
  const streamEl = document.getElementById("livechatStream");
  const pillsEl = document.getElementById("livechatRoomPills");
  const statusPillEl = document.getElementById("livechatAgentStatusPill");
  const statusLedEl = document.getElementById("livechatStatusLed");
  const statusTextEl = document.getElementById("livechatAgentStatusText");
  const signoutBtn = document.getElementById("livechatSignoutBtn");

  function formatLocalTime(iso) {
    if (!iso) return "";
    try {
      return new Intl.DateTimeFormat("en-US", {
        timeZone: "America/Los_Angeles",
        hour: "numeric",
        minute: "2-digit"
      }).format(new Date(iso));
    } catch {
      return "";
    }
  }

  function renderBubble(msg) {
    if (msg.message_id && renderedIds.has(msg.message_id)) return;
    if (msg.message_id) renderedIds.add(msg.message_id);

    const isAgent = msg.sender_id === "agent:joe_sheldon";
    const group = document.createElement("div");
    group.className = `chat-bubble-group ${isAgent ? "is-agent" : "is-client"}`;

    const meta = document.createElement("span");
    meta.className = "chat-bubble-meta";
    const authorLabel = isAgent ? "Joe Sheldon" : (msg.sender_name || "You");
    meta.textContent = `${authorLabel} • ${formatLocalTime(msg.created_at)}`;

    const bubble = document.createElement("div");
    bubble.className = "chat-bubble";
    bubble.textContent = msg.message_body;

    group.appendChild(meta);
    group.appendChild(bubble);
    streamEl.appendChild(group);
    streamEl.scrollTop = streamEl.scrollHeight;
  }

  function renderAgentStatus(statusObj) {
    if (!statusObj || !statusObj.label) {
      statusPillEl.classList.add("is-hidden");
      return;
    }
    statusTextEl.textContent = statusObj.label;
    statusLedEl.classList.toggle("is-emerald", statusObj.tone === "emerald");
    statusPillEl.classList.remove("is-hidden");
  }

  function renderRoomPills() {
    if (!userGroups || userGroups.length === 0) {
      pillsEl.classList.add("is-hidden");
      return;
    }
    pillsEl.innerHTML = "";
    const rooms = [
      { key: `user:${currentUser.customer_uuid}`, label: "Direct Concierge" },
      ...userGroups.map(g => ({ key: `group:${g.group_id}`, label: g.display_name }))
    ];
    rooms.forEach(r => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `chat-room-pill ${r.key === activeRoomKey ? "is-active" : ""}`;
      btn.textContent = r.label;
      btn.onclick = () => connectToRoom(r.key);
      pillsEl.appendChild(btn);
    });
    pillsEl.classList.remove("is-hidden");
  }

  // The same host may have signed out or resumed another account in a different tab.
  const chatChanges = typeof BroadcastChannel === 'function' ? new BroadcastChannel('mss-chat-session') : null;
  if (chatChanges) chatChanges.onmessage = () => { if (socket) clearChat(); };
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && socket && socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({type:'ping'}));
    }
  });

  // Never restore old messages from the browser back-forward cache.
  window.addEventListener('pagehide', () => { if (socket) clearChat(); });
  window.addEventListener('pageshow', event => {
    if (event.persisted) bootstrapSession();
  });

  function clearChat() {
    const previous = socket;
    socket = null;
    if (previous) previous.close();
    currentUser = null;
    userGroups = [];
    activeRoomKey = null;
    streamEl.replaceChildren();
    pillsEl.replaceChildren();
    renderedIds.clear();
    renderAgentStatus(null);
    document.getElementById("livechatInput").value = "";
    document.getElementById("livechatIntakeForm").reset();
    activeView.classList.add("is-hidden");
    signoutBtn.classList.add("is-hidden");
    intakeView.classList.remove("is-hidden");
  }

  function connectToRoom(roomKey) {
    if (socket) {
      socket.close();
      socket = null;
    }
    renderAgentStatus(null);
    activeRoomKey = roomKey;
    renderedIds.clear();
    streamEl.innerHTML = "";
    renderRoomPills();

    socket = new WebSocket(`${WS_BASE}/api/chat/ws?room=${encodeURIComponent(roomKey)}`);
    const connection = socket;
    connection.onclose = () => {
      if (socket !== connection) return;
      clearChat();
      const error = document.getElementById("livechatError");
      error.textContent = "Chat disconnected. Reload to reconnect or start a new chat.";
      error.classList.remove("is-hidden");
    };
    connection.onmessage = (event) => {
      if (socket !== connection) return;
      const data = JSON.parse(event.data);
      if (data.type === "init") {
        (data.messages || []).forEach(renderBubble);
        renderAgentStatus(data.agent_status);
      } else if (data.type === "message") {
        renderBubble(data.message);
      } else if (data.type === "agent_reply") {
        renderAgentStatus(null);
        renderBubble(data.message);
      } else if (data.type === "agent_status") {
        renderAgentStatus(data.status);
      }
    };
  }

  function showActiveConsole(customer, groups) {
    currentUser = customer;
    userGroups = groups || [];
    intakeView.classList.add("is-hidden");
    verifyView.classList.add("is-hidden");
    activeView.classList.remove("is-hidden");
    signoutBtn.classList.remove("is-hidden");
    connectToRoom(`${customer.guest ? "guest" : "user"}:${customer.customer_uuid}`);
  }

  document.getElementById("livechatIntakeForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errBox = document.getElementById("livechatError");
    const btn = document.getElementById("livechatIntakeBtn");
    errBox.classList.add("is-hidden");
    const resume = e.submitter?.value === "resume";
    const emailField = e.currentTarget.querySelector('input[type=email]');
    if (resume && !emailField.reportValidity()) return;
    const resumeButton = e.currentTarget.querySelector('[value="resume"]');
    resumeButton.disabled = true;
    btn.disabled = true;
    btn.textContent = "Connecting...";

    try {
      const res = await fetch(`${API_BASE}/api/chat/${resume ? "resume" : "init"}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          first_name: document.getElementById("livechatFirstName").value,
          last_name: document.getElementById("livechatLastName").value,
          email: document.getElementById("livechatEmail").value,
          return_url: window.location.origin + window.location.pathname
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Unable to start chat.");

      if (data.status === "verification_required") {
        intakeView.classList.add("is-hidden");
        verifyView.classList.remove("is-hidden");
      } else if (data.status === "connected") {
        chatChanges?.postMessage("changed");
        showActiveConsole(data.customer, data.groups);
        setTimeout(() => document.getElementById("livechatInput")?.focus(), 100);
      }
    } catch (err) {
      errBox.textContent = err.message;
      errBox.classList.remove("is-hidden");
    } finally {
      resumeButton.disabled = false;
      btn.disabled = false;
      btn.textContent = "Start guest chat";
    }
  });

  document.getElementById("livechatComposer").addEventListener("submit", (e) => {
    e.preventDefault();
    const input = document.getElementById("livechatInput");
    const text = input.value.trim();
    if (!text || !socket || socket.readyState !== WebSocket.OPEN) return;

    socket.send(JSON.stringify({
      type: "message",
      text,
      page_url: window.location.origin + window.location.pathname,
      page_title: document.title,
      parcel_number: ""
    }));
    input.value = "";
  });

  document.getElementById("livechatResetBtn").addEventListener("click", () => {
    verifyView.classList.add("is-hidden");
    intakeView.classList.remove("is-hidden");
  });

  signoutBtn.addEventListener("click", async () => {
    clearChat();
    try {
      const response = await fetch(`${API_BASE}/api/chat/logout`, {method:"POST", credentials:"include"});
      if (!response.ok) throw new Error();
      chatChanges?.postMessage("changed");
    } catch {
      const error = document.getElementById("livechatError");
      error.textContent = "Sign-out could not be confirmed. Reconnect and try again.";
      error.classList.remove("is-hidden");
    }
  });

  // Hydrate existing HttpOnly __Host-mss_chat cookie on load
  async function bootstrapSession() {
    try {
      const res = await fetch(`${API_BASE}/api/chat/me`, { credentials: "include" });
      const data = await res.json();
      if ((data.authenticated || data.guest) && data.customer) {
        showActiveConsole(data.customer, data.groups);
      }
    } catch {}
  }
  bootstrapSession();
})();
