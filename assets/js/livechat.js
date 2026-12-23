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

  function connectToRoom(roomKey) {
    if (socket) {
      socket.close();
      socket = null;
    }
    activeRoomKey = roomKey;
    renderedIds.clear();
    streamEl.innerHTML = "";
    renderRoomPills();

    socket = new WebSocket(`${WS_BASE}/api/chat/ws?room=${encodeURIComponent(roomKey)}`);
    socket.onmessage = (event) => {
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
    connectToRoom(`user:${customer.customer_uuid}`);
  }

  document.getElementById("livechatIntakeForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errBox = document.getElementById("livechatError");
    const btn = document.getElementById("livechatIntakeBtn");
    errBox.classList.add("is-hidden");
    btn.disabled = true;
    btn.textContent = "Connecting...";

    try {
      const res = await fetch(`${API_BASE}/api/chat/init`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          first_name: document.getElementById("livechatFirstName").value,
          last_name: document.getElementById("livechatLastName").value,
          email: document.getElementById("livechatEmail").value,
          return_url: window.location.href
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Unable to start chat.");

      if (data.status === "verification_required") {
        document.getElementById("livechatVerifyName").textContent = data.first_name || "back";
        intakeView.classList.add("is-hidden");
        verifyView.classList.remove("is-hidden");
      } else if (data.status === "connected") {
        showActiveConsole(data.customer, data.groups);
        setTimeout(() => document.getElementById("livechatInput")?.focus(), 100);
      }
    } catch (err) {
      errBox.textContent = err.message;
      errBox.classList.remove("is-hidden");
    } finally {
      btn.disabled = false;
      btn.textContent = "Start Chat";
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
      page_url: window.location.href,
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
    if (socket) socket.close();
    await fetch(`${API_BASE}/api/chat/logout`, { method: "POST", credentials: "include" });
    currentUser = null;
    userGroups = [];
    activeView.classList.add("is-hidden");
    signoutBtn.classList.add("is-hidden");
    intakeView.classList.remove("is-hidden");
  });

  // Hydrate existing HttpOnly mss_session cookie on load
  (async () => {
    try {
      const res = await fetch(`${API_BASE}/api/chat/me`, { credentials: "include" });
      const data = await res.json();
      if (data.authenticated && data.customer) {
        showActiveConsole(data.customer, data.groups);
      }
    } catch {}
  })();
})();
