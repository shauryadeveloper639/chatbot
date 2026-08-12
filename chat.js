/* ==========================================================================
   CHATPULSE CLIENT APPLICATION LOGIC & REAL-TIME WEBSOCKET AGENT
   ========================================================================== */

let socket = null;
let currentUser = null;
let activeRecipient = null; // null or username or 'general'
let currentChannelType = 'private'; // 'private' or 'general'
let usersList = [];
let messagesMap = {}; // recipient -> array of messages
let unreadMap = {}; // sender -> unread count
let typingTimer = null;
let soundEnabled = true;
let currentAttachmentBase64 = null;

// WebRTC Global State
let peerConnection = null;
let localStream = null;
let remoteStream = null;
let currentCallPeer = null;
let pendingIncomingCall = null;
let callDurationTimer = null;
let callSecondsElapsed = 0;

const rtcConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' }
  ]
};

// Initialize on Document Loaded
document.addEventListener('DOMContentLoaded', () => {
  initSocketConnection();
  checkStoredSession();
  setupEventListeners();
});

// Socket.io Connection Setup
function initSocketConnection() {
  try {
    socket = io();

    socket.on('connect', () => {
      console.log('⚡ Connected to ChatPulse WebSocket Server');
      if (currentUser) {
        socket.emit('user_join', { username: currentUser.username });
      }
    });

    socket.on('receive_message', (msgObj) => {
      handleIncomingSocketMessage(msgObj);
    });

    socket.on('user_status', (statusData) => {
      handleUserStatusChange(statusData);
    });

    socket.on('user_typing', (typingData) => {
      handleUserTypingSocket(typingData);
    });

    socket.on('messages_read', (data) => {
      handleMessagesReadSocket(data);
    });

    // WebRTC Calling Listeners
    socket.on('incoming_call', (callData) => {
      handleIncomingCallEvent(callData);
    });

    socket.on('call_accepted', async (data) => {
      handleCallAcceptedEvent(data);
    });

    socket.on('ice_candidate', async (data) => {
      if (peerConnection && data.candidate) {
        try {
          await peerConnection.addIceCandidate(new RTCIceCandidate(data.candidate));
        } catch (e) { console.error('ICE Candidate Error:', e); }
      }
    });

    socket.on('call_rejected', () => {
      alert('Call was declined by the user.');
      cleanupCallSession();
    });

    socket.on('call_ended', () => {
      cleanupCallSession();
    });

    socket.on('call_failed', (data) => {
      alert(data.reason || 'Call failed.');
      cleanupCallSession();
    });

  } catch (err) {
    console.error('Socket initialization error:', err);
  }
}

// Session Check
function checkStoredSession() {
  const savedUserJson = localStorage.getItem('chatpulse_user');
  if (savedUserJson) {
    try {
      currentUser = JSON.parse(savedUserJson);
      updateUserUIState();
      fetchUsersList();
      if (socket && socket.connected) {
        socket.emit('user_join', { username: currentUser.username });
      }
    } catch (e) {
      localStorage.removeItem('chatpulse_user');
      openAuthModal();
    }
  } else {
    // Automatically select default demo user for instant seamless experience
    quickLoginDemo('alex');
  }
}

function setupEventListeners() {
  const messageInput = document.getElementById('messageInput');
  if (messageInput) {
    messageInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        document.getElementById('chatComposerForm').requestSubmit();
      }
    });
  }
}

// UI State Updates for Logged-In User
function updateUserUIState() {
  if (!currentUser) return;

  document.getElementById('currentUserName').textContent = currentUser.name;
  document.getElementById('currentUserAvatar').src = currentUser.avatar;
  document.getElementById('currentUserStatus').innerHTML = '<i class="fa-solid fa-circle online-dot"></i> Online';

  closeAuthModal();
}

// FETCH ALL USERS
async function fetchUsersList() {
  try {
    const res = await fetch('/api/users');
    if (!res.ok) return;
    const data = await res.json();
    
    // Filter out current user from contacts list
    usersList = data;
    renderConversationsList();
  } catch (e) {
    console.error('Failed to fetch users:', e);
  }
}

// Render Conversations Sidebar
function renderConversationsList(filterQuery = '') {
  const container = document.getElementById('conversationsList');
  if (!container) return;

  container.innerHTML = '';

  const query = filterQuery.toLowerCase().trim();

  const filteredUsers = usersList.filter(u => {
    if (currentUser && u.username === currentUser.username) return false;
    if (!query) return true;
    return u.name.toLowerCase().includes(query) || u.username.toLowerCase().includes(query);
  });

  if (filteredUsers.length === 0 && currentChannelType === 'private') {
    container.innerHTML = `
      <div style="padding: 1.5rem; text-align: center; color: var(--text-muted); font-size: 0.85rem;">
        <i class="fa-solid fa-user-slash" style="font-size: 1.5rem; margin-bottom: 0.5rem; display: block;"></i>
        No contacts found.
      </div>
    `;
    return;
  }

  filteredUsers.forEach(user => {
    const isSelected = activeRecipient === user.username && currentChannelType === 'private';
    const isOnline = user.isOnline;
    const unreadCount = unreadMap[user.username] || 0;

    const item = document.createElement('div');
    item.className = `conversation-item ${isSelected ? 'active' : ''}`;
    item.onclick = () => selectRecipient(user.username);

    item.innerHTML = `
      <div class="item-avatar-wrap">
        <img src="${user.avatar}" class="item-avatar" alt="${user.name}">
        <span class="status-badge-dot ${isOnline ? 'online' : ''}"></span>
      </div>
      <div class="item-details">
        <div class="item-top-row">
          <span class="item-title">${user.name}</span>
          <span class="item-time">${isOnline ? 'Online' : 'Offline'}</span>
        </div>
        <div class="item-bottom-row">
          <span class="item-preview">${user.statusMessage || user.role || 'Available for chat'}</span>
          ${unreadCount > 0 ? `<span class="unread-count-badge">${unreadCount}</span>` : ''}
        </div>
      </div>
    `;
    container.appendChild(item);
  });
}

// Filter Users Search Input
function filterUsersList() {
  const query = document.getElementById('userSearchInput').value;
  renderConversationsList(query);
}

// Select Conversation Partner
async function selectRecipient(targetUsername) {
  activeRecipient = targetUsername;
  currentChannelType = (targetUsername === 'general') ? 'general' : 'private';

  // Reset unread count for selected user
  if (unreadMap[targetUsername]) {
    delete unreadMap[targetUsername];
    renderConversationsList();
  }

  // Update Header UI
  updateHeaderUI();

  // Hide empty welcome card
  const emptyCard = document.getElementById('welcomeEmptyCard');
  if (emptyCard) emptyCard.style.display = 'none';

  // Close mobile sidebar if open
  const sidebar = document.getElementById('chatSidebar');
  if (sidebar) sidebar.classList.remove('active');

  // Emit mark_read to server so sender gets real-time blue tick read receipts!
  if (socket && currentUser && targetUsername !== 'general') {
    socket.emit('mark_read', {
      sender: targetUsername,
      recipient: currentUser.username
    });
  }

  // Load Messages History
  await loadMessagesHistory();
}

// Switch Sidebar Channel Tab ('private' vs 'general')
function switchChannelTab(tabType) {
  document.getElementById('tabPrivate').classList.toggle('active', tabType === 'private');
  document.getElementById('tabGeneral').classList.toggle('active', tabType === 'general');

  if (tabType === 'general') {
    selectRecipient('general');
  } else if (usersList.length > 0) {
    const firstUser = usersList.find(u => !currentUser || u.username !== currentUser.username);
    if (firstUser) selectRecipient(firstUser.username);
  }
}

// Update Chat Area Header
function updateHeaderUI() {
  const avatarEl = document.getElementById('targetAvatar');
  const nameEl = document.getElementById('targetName');
  const roleEl = document.getElementById('targetRole');
  const subtextEl = document.getElementById('targetSubtext');
  const badgeEl = document.getElementById('targetStatusBadge');

  if (activeRecipient === 'general') {
    avatarEl.src = 'https://images.unsplash.com/photo-1522071820081-009f0129c71c?w=150&auto=format&fit=crop&q=80';
    nameEl.textContent = 'Global Lounge (All Members)';
    roleEl.textContent = 'Public Room';
    subtextEl.textContent = 'Public chat room for everyone currently online on ChatPulse';
    badgeEl.className = 'online-pulse-badge';
  } else {
    const targetUser = usersList.find(u => u.username === activeRecipient);
    if (targetUser) {
      avatarEl.src = targetUser.avatar;
      nameEl.textContent = targetUser.name;
      roleEl.textContent = targetUser.role || 'Member';
      subtextEl.textContent = targetUser.isOnline ? 'Active Now' : 'Offline';
      badgeEl.className = `online-pulse-badge ${targetUser.isOnline ? '' : 'offline'}`;
    }
  }

  renderConversationsList();
}

// Load Chat History
async function loadMessagesHistory() {
  if (!activeRecipient || !currentUser) return;

  try {
    let url = '';
    if (activeRecipient === 'general') {
      url = '/api/messages?channel=general';
    } else {
      url = `/api/messages?user1=${currentUser.username}&user2=${activeRecipient}`;
    }

    const res = await fetch(url);
    if (!res.ok) return;

    const msgs = await res.json();
    messagesMap[activeRecipient] = msgs;

    renderMessagesStream();
  } catch (e) {
    console.error('Error loading message history:', e);
  }
}

// Render Messages in Main Container with WhatsApp Ticks
function renderMessagesStream() {
  const container = document.getElementById('messagesContainer');
  if (!container || !activeRecipient) return;

  container.innerHTML = '';

  const msgs = messagesMap[activeRecipient] || [];

  if (msgs.length === 0) {
    container.innerHTML = `
      <div style="margin: auto; text-align: center; color: var(--text-muted); font-size: 0.88rem;">
        <i class="fa-solid fa-comments" style="font-size: 2rem; margin-bottom: 0.6rem; color: var(--primary-indigo);"></i>
        <p>No messages here yet. Send a greeting to start chatting!</p>
      </div>
    `;
    return;
  }

  msgs.forEach(msg => {
    const isOutgoing = (currentUser && msg.sender === currentUser.username);

    // Find sender details
    let senderName = msg.sender;
    let senderAvatar = 'https://api.dicebear.com/7.x/avataaars/svg?seed=' + msg.sender;

    if (isOutgoing) {
      senderName = currentUser.name;
      senderAvatar = currentUser.avatar;
    } else {
      const found = usersList.find(u => u.username === msg.sender);
      if (found) {
        senderName = found.name;
        senderAvatar = found.avatar;
      }
    }

    const msgRow = document.createElement('div');
    msgRow.className = `msg-row ${isOutgoing ? 'outgoing' : 'incoming'}`;

    const formattedTime = new Date(msg.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

    // WhatsApp Tick Status HTML
    let tickHtml = '';
    if (isOutgoing && activeRecipient !== 'general') {
      const status = msg.status || 'sent';
      if (status === 'read') {
        tickHtml = `<span class="tick-status tick-read" title="Seen by recipient">✓✓</span>`;
      } else if (status === 'delivered') {
        tickHtml = `<span class="tick-status tick-delivered" title="Delivered to recipient">✓✓</span>`;
      } else {
        tickHtml = `<span class="tick-status tick-sent" title="Sent to server">✓</span>`;
      }
    }

    const senderTagHtml = isOutgoing
      ? `<span class="msg-sender-name self-label">You</span>`
      : `<span class="msg-sender-name">${senderName}</span>`;

    msgRow.innerHTML = `
      <img src="${senderAvatar}" class="msg-avatar" alt="${senderName}">
      <div class="msg-bubble">
        ${senderTagHtml}
        ${msg.text ? `<div>${escapeHtml(msg.text)}</div>` : ''}
        ${msg.media ? `<img src="${msg.media}" class="msg-media-img" onclick="window.open('${msg.media}')" alt="Attachment">` : ''}
        <div class="msg-footer-meta">
          <span>${formattedTime}</span>
          ${tickHtml}
        </div>
      </div>
    `;

    container.appendChild(msgRow);
  });

  // Auto Scroll to Bottom
  container.scrollTop = container.scrollHeight;
}

// Send Message Handler
function handleSendMessage(e) {
  e.preventDefault();
  if (!activeRecipient || !currentUser) {
    openAuthModal();
    return;
  }

  const inputEl = document.getElementById('messageInput');
  const text = inputEl.value.trim();
  const media = currentAttachmentBase64;

  if (!text && !media) return;

  const msgPayload = {
    sender: currentUser.username,
    recipient: activeRecipient,
    text: text,
    media: media
  };

  // Emit to Socket.io
  if (socket) {
    socket.emit('send_message', msgPayload);
  }

  // Clear inputs & previews
  inputEl.value = '';
  removeAttachment();
  toggleEmojiDrawer(false);

  // Play send audio
  if (soundEnabled) {
    const audio = document.getElementById('messageSendSound');
    if (audio) { audio.currentTime = 0; audio.play().catch(() => {}); }
  }
}

// Incoming Real-time Socket Message Processor
function handleIncomingSocketMessage(msgObj) {
  const conversationKey = (msgObj.recipient === 'general')
    ? 'general'
    : (msgObj.sender === currentUser.username ? msgObj.recipient : msgObj.sender);

  if (!messagesMap[conversationKey]) {
    messagesMap[conversationKey] = [];
  }

  // Avoid duplicates
  if (!messagesMap[conversationKey].some(m => m.id === msgObj.id)) {
    messagesMap[conversationKey].push(msgObj);
  }

  // If conversation currently open, update stream
  if (activeRecipient === conversationKey) {
    renderMessagesStream();
  } else {
    // Increment unread count badge
    unreadMap[conversationKey] = (unreadMap[conversationKey] || 0) + 1;
    renderConversationsList();
  }

  // Play receive sound if incoming from someone else
  if (currentUser && msgObj.sender !== currentUser.username && soundEnabled) {
    const audio = document.getElementById('messageRecvSound');
    if (audio) { audio.currentTime = 0; audio.play().catch(() => {}); }
  }
}

// Typing socket event handling
function handleInputTyping() {
  if (!socket || !activeRecipient || !currentUser) return;

  socket.emit('typing', {
    sender: currentUser.username,
    recipient: activeRecipient,
    isTyping: true
  });

  clearTimeout(typingTimer);
  typingTimer = setTimeout(() => {
    socket.emit('typing', {
      sender: currentUser.username,
      recipient: activeRecipient,
      isTyping: false
    });
  }, 2000);
}

function handleUserTypingSocket(typingData) {
  const { sender, recipient, isTyping } = typingData;

  if (activeRecipient === sender || (activeRecipient === 'general' && recipient === 'general')) {
    const indicator = document.getElementById('typingIndicatorBar');
    const textEl = document.getElementById('typingText');

    if (isTyping) {
      indicator.style.display = 'flex';
      const senderUser = usersList.find(u => u.username === sender);
      textEl.textContent = `${senderUser ? senderUser.name : sender} is typing...`;
    } else {
      indicator.style.display = 'none';
    }
  }
}

function handleUserStatusChange(statusData) {
  const { username, isOnline } = statusData;
  const user = usersList.find(u => u.username === username);
  if (user) {
    user.isOnline = isOnline;
    renderConversationsList();
    if (activeRecipient === username) {
      updateHeaderUI();
    }
  }
}

// Handle real-time read receipt notification (turns ticks blue ✓✓)
function handleMessagesReadSocket(data) {
  const { sender, recipient } = data || {};
  if (currentUser && sender === currentUser.username) {
    const msgs = messagesMap[recipient] || [];
    msgs.forEach(m => {
      if (m.sender === currentUser.username) {
        m.status = 'read';
      }
    });
    if (activeRecipient === recipient) {
      renderMessagesStream();
    }
  }
}

// Theme Switcher (Dark Mode / Light Mode)
function toggleAppTheme() {
  const body = document.body;
  const isDark = body.classList.contains('dark-theme');
  if (isDark) {
    body.classList.remove('dark-theme');
    body.classList.add('light-theme');
    localStorage.setItem('chatpulse_theme', 'light');
  } else {
    body.classList.remove('light-theme');
    body.classList.add('dark-theme');
    localStorage.setItem('chatpulse_theme', 'dark');
  }
  updateThemeIcons();
}

function updateThemeIcons() {
  const icon = document.getElementById('themeHeaderIcon');
  if (icon) {
    icon.className = document.body.classList.contains('dark-theme') ? 'fa-solid fa-moon' : 'fa-solid fa-sun';
  }
}

// Media Attachment Handler
function handleFileSelected(input) {
  if (input.files && input.files[0]) {
    const file = input.files[0];
    const reader = new FileReader();
    reader.onload = (e) => {
      currentAttachmentBase64 = e.target.result;
      document.getElementById('attachedImgPreview').src = currentAttachmentBase64;
      document.getElementById('attachmentPreviewCard').style.display = 'flex';
    };
    reader.readAsDataURL(file);
  }
}

function removeAttachment() {
  currentAttachmentBase64 = null;
  document.getElementById('attachmentPreviewCard').style.display = 'none';
  document.getElementById('mediaFileInput').value = '';
}

// Emoji Picker Drawer Toggle
function toggleEmojiDrawer(forceState) {
  const drawer = document.getElementById('emojiDrawer');
  if (typeof forceState === 'boolean') {
    drawer.style.display = forceState ? 'block' : 'none';
  } else {
    drawer.style.display = (drawer.style.display === 'none') ? 'block' : 'none';
  }
}

function insertEmoji(emoji) {
  const input = document.getElementById('messageInput');
  input.value += emoji;
  input.focus();
}

// Toggle Message Search
function toggleMessageSearch() {
  const bar = document.getElementById('msgSearchBar');
  bar.style.display = (bar.style.display === 'none') ? 'flex' : 'none';
}

function filterCurrentMessages() {
  const query = document.getElementById('msgSearchInput').value.toLowerCase().trim();
  const rows = document.querySelectorAll('.msg-row');
  rows.forEach(row => {
    const text = row.textContent.toLowerCase();
    row.style.display = text.includes(query) ? 'flex' : 'none';
  });
}

// Sound Toggle
function toggleChatSound() {
  soundEnabled = !soundEnabled;
  const btn = document.getElementById('btnSoundToggle');
  btn.innerHTML = soundEnabled
    ? '<i class="fa-solid fa-volume-high"></i> Sound ON'
    : '<i class="fa-solid fa-volume-xmark"></i> Sound OFF';
}

// AUTH MODAL LOGIC
function openAuthModal() {
  hideAuthAlert();
  document.getElementById('authModal').classList.add('active');
}

function closeAuthModal() {
  hideAuthAlert();
  document.getElementById('authModal').classList.remove('active');
}

function showAuthAlert(message) {
  const box = document.getElementById('authAlertMsg');
  if (box) {
    box.textContent = message;
    box.style.display = 'block';
  }
}

function hideAuthAlert() {
  const box = document.getElementById('authAlertMsg');
  if (box) {
    box.style.display = 'none';
    box.textContent = '';
  }
}

function switchAuthTab(tab) {
  hideAuthAlert();
  const tabLogin = document.getElementById('authTabLogin');
  const tabSignup = document.getElementById('authTabSignup');
  const formLogin = document.getElementById('loginForm');
  const formSignup = document.getElementById('signupForm');

  if (tabLogin) tabLogin.classList.toggle('active', tab === 'login');
  if (tabSignup) tabSignup.classList.toggle('active', tab === 'signup');
  if (formLogin) formLogin.style.display = (tab === 'login') ? 'block' : 'none';
  if (formSignup) formSignup.style.display = (tab === 'signup') ? 'block' : 'none';
}

async function quickLoginDemo(username) {
  try {
    const res = await fetch('/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password: 'password123' })
    });
    const data = await res.json();
    if (data.success) {
      currentUser = data.user;
      localStorage.setItem('chatpulse_user', JSON.stringify(currentUser));
      updateUserUIState();
      await fetchUsersList();
      if (socket) socket.emit('user_join', { username: currentUser.username });

      // Pick conversation partner
      const partner = usersList.find(u => u.username !== currentUser.username);
      if (partner) {
        selectRecipient(partner.username);
      } else {
        selectRecipient('general');
      }
    }
  } catch (e) {
    console.error('Quick login error:', e);
  }
}

async function handleUserLogin(e) {
  e.preventDefault();
  hideAuthAlert();

  const username = document.getElementById('loginUsername').value.trim();
  const password = document.getElementById('loginPassword').value.trim();

  if (!username || !password) {
    showAuthAlert('Please enter both username and password.');
    return;
  }

  try {
    const res = await fetch('/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password })
    });
    const data = await res.json();

    if (data.success) {
      currentUser = data.user;
      localStorage.setItem('chatpulse_user', JSON.stringify(currentUser));
      updateUserUIState();
      await fetchUsersList();

      if (socket) socket.emit('user_join', { username: currentUser.username });

      // Auto select contact upon login
      const firstUser = usersList.find(u => u.username !== currentUser.username);
      if (firstUser) {
        selectRecipient(firstUser.username);
      } else {
        selectRecipient('general');
      }
    } else {
      showAuthAlert(data.message || 'Invalid login details. Please try again.');
    }
  } catch (e) {
    showAuthAlert('Server error during sign in. Please check your connection.');
  }
}

async function handleUserRegister(e) {
  e.preventDefault();
  hideAuthAlert();

  const username = document.getElementById('regUsername').value.trim();
  const name = document.getElementById('regFullName').value.trim();
  const password = document.getElementById('regPassword').value.trim();
  const statusMessage = document.getElementById('regStatusMsg').value.trim();

  if (!username || !name || !password) {
    showAuthAlert('Username, Full Name, and Password are required.');
    return;
  }

  try {
    const res = await fetch('/api/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, name, password, statusMessage })
    });
    const data = await res.json();

    if (data.success) {
      currentUser = data.user;
      localStorage.setItem('chatpulse_user', JSON.stringify(currentUser));
      updateUserUIState();
      await fetchUsersList();

      if (socket) socket.emit('user_join', { username: currentUser.username });

      const firstUser = usersList.find(u => u.username !== currentUser.username);
      if (firstUser) {
        selectRecipient(firstUser.username);
      } else {
        selectRecipient('general');
      }
    } else {
      showAuthAlert(data.message || 'Registration failed.');
    }
  } catch (e) {
    showAuthAlert('Registration server error. Please try again.');
  }
}

function handleLogout() {
  if (confirm('Are you sure you want to log out?')) {
    if (socket && currentUser) {
      socket.emit('user_logout', { username: currentUser.username });
    }
    localStorage.removeItem('chatpulse_user');
    currentUser = null;
    location.reload();
  }
}

function toggleMobileSidebar() {
  const sidebar = document.getElementById('chatSidebar');
  sidebar.classList.toggle('active');
}

function escapeHtml(text) {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

/* ==================== WEBRTC CALLING ENGINE ==================== */
async function startCall(callType) {
  if (!activeRecipient || activeRecipient === 'general') {
    alert('Please select a specific contact to start a call.');
    return;
  }
  if (!currentUser) {
    openAuthModal();
    return;
  }

  currentCallPeer = activeRecipient;
  const isVideo = (callType === 'video');

  try {
    localStream = await navigator.mediaDevices.getUserMedia({
      audio: true,
      video: isVideo ? { width: 1280, height: 720 } : false
    });

    document.getElementById('localVideo').srcObject = localStream;
    document.getElementById('localVideoWrap').style.display = isVideo ? 'block' : 'none';

    createPeerConnection();

    localStream.getTracks().forEach(track => {
      peerConnection.addTrack(track, localStream);
    });

    const offer = await peerConnection.createOffer();
    await peerConnection.setLocalDescription(offer);

    socket.emit('call_user', {
      to: currentCallPeer,
      from: currentUser.username,
      offer: offer,
      callType: callType
    });

    openActiveCallScreen(currentCallPeer, 'Calling...');

  } catch (err) {
    console.error('Media permission error:', err);
    alert('Could not access microphone/camera. Please allow permissions in your browser settings.');
    cleanupCallSession();
  }
}

function handleIncomingCallEvent(callData) {
  pendingIncomingCall = callData;
  const callerUser = usersList.find(u => u.username === callData.from) || { name: callData.from, avatar: 'https://api.dicebear.com/7.x/avataaars/svg?seed=' + callData.from };

  document.getElementById('incomingCallerName').textContent = callerUser.name;
  document.getElementById('incomingCallerAvatar').src = callerUser.avatar;
  document.getElementById('incomingCallTypeBadge').innerHTML = (callData.callType === 'video')
    ? '<i class="fa-solid fa-video"></i> Incoming Video Call'
    : '<i class="fa-solid fa-phone"></i> Incoming Voice Call';

  document.getElementById('incomingCallModal').classList.add('active');

  const ringtone = document.getElementById('callRingtone');
  if (ringtone) { ringtone.currentTime = 0; ringtone.play().catch(() => {}); }
}

async function acceptIncomingCall() {
  if (!pendingIncomingCall) return;

  const { from, offer, callType } = pendingIncomingCall;
  currentCallPeer = from;
  const isVideo = (callType === 'video');

  const ringtone = document.getElementById('callRingtone');
  if (ringtone) ringtone.pause();

  document.getElementById('incomingCallModal').classList.remove('active');

  try {
    localStream = await navigator.mediaDevices.getUserMedia({
      audio: true,
      video: isVideo ? { width: 1280, height: 720 } : false
    });

    document.getElementById('localVideo').srcObject = localStream;
    document.getElementById('localVideoWrap').style.display = isVideo ? 'block' : 'none';

    createPeerConnection();

    localStream.getTracks().forEach(track => {
      peerConnection.addTrack(track, localStream);
    });

    await peerConnection.setRemoteDescription(new RTCSessionDescription(offer));
    const answer = await peerConnection.createAnswer();
    await peerConnection.setLocalDescription(answer);

    socket.emit('answer_call', {
      to: from,
      from: currentUser.username,
      answer: answer
    });

    openActiveCallScreen(from, 'Connected');
    startCallTimer();

  } catch (err) {
    console.error('Failed to accept call:', err);
    alert('Could not access microphone/camera for incoming call.');
    declineIncomingCall();
  }
}

function declineIncomingCall() {
  const ringtone = document.getElementById('callRingtone');
  if (ringtone) ringtone.pause();

  document.getElementById('incomingCallModal').classList.remove('active');

  if (pendingIncomingCall && socket) {
    socket.emit('reject_call', {
      to: pendingIncomingCall.from,
      from: currentUser ? currentUser.username : 'unknown'
    });
  }
  pendingIncomingCall = null;
}

async function handleCallAcceptedEvent(data) {
  if (peerConnection && data.answer) {
    await peerConnection.setRemoteDescription(new RTCSessionDescription(data.answer));
    startCallTimer();
  }
}

function createPeerConnection() {
  peerConnection = new RTCPeerConnection(rtcConfiguration);

  peerConnection.onicecandidate = (event) => {
    if (event.candidate && socket && currentCallPeer) {
      socket.emit('ice_candidate', {
        to: currentCallPeer,
        candidate: event.candidate
      });
    }
  };

  peerConnection.ontrack = (event) => {
    if (!remoteStream) {
      remoteStream = new MediaStream();
      document.getElementById('remoteVideo').srcObject = remoteStream;
    }
    remoteStream.addTrack(event.track);
  };
}

function openActiveCallScreen(peerUsername, statusLabel) {
  const peer = usersList.find(u => u.username === peerUsername) || { name: peerUsername };
  document.getElementById('activeCallPeerName').textContent = `${peer.name} (${statusLabel})`;
  document.getElementById('activeCallScreen').style.display = 'flex';
}

function hangupCurrentCall() {
  if (currentCallPeer && socket) {
    socket.emit('end_call', {
      to: currentCallPeer,
      from: currentUser ? currentUser.username : ''
    });
  }
  cleanupCallSession();
}

function cleanupCallSession() {
  const ringtone = document.getElementById('callRingtone');
  if (ringtone) ringtone.pause();

  if (localStream) {
    localStream.getTracks().forEach(track => track.stop());
    localStream = null;
  }
  if (remoteStream) {
    remoteStream.getTracks().forEach(track => track.stop());
    remoteStream = null;
  }

  if (peerConnection) {
    peerConnection.close();
    peerConnection = null;
  }

  clearInterval(callDurationTimer);
  callSecondsElapsed = 0;

  document.getElementById('activeCallScreen').style.display = 'none';
  document.getElementById('incomingCallModal').classList.remove('active');
  document.getElementById('remoteVideo').srcObject = null;
  document.getElementById('localVideo').srcObject = null;

  currentCallPeer = null;
  pendingIncomingCall = null;
}

function startCallTimer() {
  clearInterval(callDurationTimer);
  callSecondsElapsed = 0;
  const timerEl = document.getElementById('activeCallTimer');

  callDurationTimer = setInterval(() => {
    callSecondsElapsed++;
    const mins = String(Math.floor(callSecondsElapsed / 60)).padStart(2, '0');
    const secs = String(callSecondsElapsed % 60).padStart(2, '0');
    if (timerEl) timerEl.textContent = `${mins}:${secs}`;
  }, 1000);
}

function toggleAudioMute() {
  if (localStream) {
    const audioTrack = localStream.getAudioTracks()[0];
    if (audioTrack) {
      audioTrack.enabled = !audioTrack.enabled;
      const btn = document.getElementById('btnToggleAudio');
      btn.classList.toggle('off', !audioTrack.enabled);
      document.getElementById('iconMic').className = audioTrack.enabled ? 'fa-solid fa-microphone' : 'fa-solid fa-microphone-slash';
    }
  }
}

function toggleVideoMute() {
  if (localStream) {
    const videoTrack = localStream.getVideoTracks()[0];
    if (videoTrack) {
      videoTrack.enabled = !videoTrack.enabled;
      const btn = document.getElementById('btnToggleVideo');
      btn.classList.toggle('off', !videoTrack.enabled);
      document.getElementById('iconCam').className = videoTrack.enabled ? 'fa-solid fa-video' : 'fa-solid fa-video-slash';
    }
  }
}

function toggleMobileSidebar() {
  const sidebar = document.getElementById('chatSidebar');
  sidebar.classList.toggle('active');
}

function escapeHtml(text) {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}
