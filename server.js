process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
require('dotenv').config({ path: process.env.ENV_FILE || 'shaurya.env' });
if (!process.env.TURSO_DATABASE_URL) {
  require('dotenv').config();
}

const express = require('express');
const cors = require('cors');
const path = require('path');
const http = require('http');
const { Server } = require('socket.io');
const dbStorage = require('./db_storage');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: '*',
    methods: ['GET', 'POST']
  }
});

app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use(express.static(__dirname));

// Active Socket Connections Tracking
const activeSockets = {}; // username -> socket.id
const socketUsernames = {}; // socket.id -> username

// JOB API ROUTES (Preserved)
let inMemoryJobs = [
  {
    id: "job1",
    title: "Urgent: Fix Bathroom Water Leakage & Install New Faucet Tap",
    category: "Plumbing",
    pay: 1500,
    desc: "We have a severe pipe leakage underneath the sink in our master bathroom. Need a skilled plumber with proper tools to seal the pipe and replace the main faucet.",
    location: "Green Park Extension, South Delhi",
    phone: "+91 98765 43210",
    providerId: "p1",
    providerName: "Rajesh Kumar",
    status: "open",
    createdAt: "2026-08-03"
  }
];

app.get('/api/jobs', (req, res) => {
  res.json(inMemoryJobs);
});

app.post('/api/jobs', (req, res) => {
  const { title = '', category = '', pay = 0, desc = '', location = '', phone = '', providerId = 'p1', providerName = 'Rajesh Kumar' } = req.body || {};
  const newJob = {
    id: "job_" + Date.now(), title, category, pay: Number(pay) || 0, desc, location, phone, providerId, providerName,
    status: 'open', createdAt: new Date().toISOString().split("T")[0]
  };
  inMemoryJobs.unshift(newJob);
  res.json({ success: true, id: newJob.id, job: newJob });
});

// STRICT AUTHENTICATION & USER API ROUTES
app.post('/api/register', (req, res) => {
  const { username, password, name, avatar, statusMessage, role } = req.body || {};

  if (!username || !password || !name) {
    return res.status(400).json({ success: false, message: 'Username, Full Name, and Password are required.' });
  }

  const cleanUsername = username.toLowerCase().trim().replace(/[^a-z0-9_]/g, '');

  if (cleanUsername.length < 3) {
    return res.status(400).json({ success: false, message: 'Username must be at least 3 characters long.' });
  }

  if (password.length < 4) {
    return res.status(400).json({ success: false, message: 'Password must be at least 4 characters long.' });
  }

  const existingUser = dbStorage.getUser(cleanUsername);
  if (existingUser) {
    return res.status(400).json({ success: false, message: 'Username already registered. Please sign in or pick another username.' });
  }

  const newUser = {
    username: cleanUsername,
    password: password,
    name: name.trim(),
    avatar: avatar || `https://api.dicebear.com/7.x/avataaars/svg?seed=${cleanUsername}`,
    statusMessage: statusMessage || 'Hey there! I am using ChatPulse.',
    role: role || 'Member',
    createdAt: new Date().toISOString()
  };

  dbStorage.saveUser(newUser);

  res.json({
    success: true,
    message: 'Account created successfully!',
    user: {
      username: newUser.username,
      name: newUser.name,
      avatar: newUser.avatar,
      statusMessage: newUser.statusMessage,
      role: newUser.role
    }
  });
});

app.post('/api/login', (req, res) => {
  const { username, password } = req.body || {};

  if (!username || !password) {
    return res.status(400).json({ success: false, message: 'Please enter both username and password.' });
  }

  const cleanUsername = username.toLowerCase().trim();
  const user = dbStorage.getUser(cleanUsername);

  if (!user) {
    return res.status(404).json({ success: false, message: 'Account not found. Please click "New Account" to register.' });
  }

  if (user.password !== password) {
    return res.status(401).json({ success: false, message: 'Incorrect password. Please try again.' });
  }

  res.json({
    success: true,
    message: 'Login successful!',
    user: {
      username: user.username,
      name: user.name,
      avatar: user.avatar,
      statusMessage: user.statusMessage,
      role: user.role
    }
  });
});

app.get('/api/users', (req, res) => {
  const allUsersMap = dbStorage.getUsers();
  const userList = Object.values(allUsersMap).map(u => ({
    username: u.username,
    name: u.name,
    avatar: u.avatar,
    statusMessage: u.statusMessage,
    role: u.role,
    isOnline: !!activeSockets[u.username]
  }));
  res.json(userList);
});

// MESSAGES HISTORY ROUTE
app.get('/api/messages', (req, res) => {
  const { user1, user2, channel } = req.query;
  const messages = dbStorage.getMessages(user1, user2, channel);
  res.json(messages.sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp)));
});

// SOCKET.IO REAL-TIME ENGINE & WEBRTC SIGNALING
io.on('connection', (socket) => {

  // User socket registration
  socket.on('user_join', (data) => {
    const { username } = data || {};
    if (!username) return;

    activeSockets[username] = socket.id;
    socketUsernames[socket.id] = username;

    console.log(`👤 User Connected Online: ${username} (${socket.id})`);

    // Broadcast online status to all connected clients
    io.emit('user_status', {
      username,
      isOnline: true,
      activeUsers: Object.keys(activeSockets)
    });
  });

  // Explicit User Logout
  socket.on('user_logout', (data) => {
    const { username } = data || {};
    if (username && activeSockets[username]) {
      delete activeSockets[username];
      delete socketUsernames[socket.id];
      console.log(`🔴 User Explicit Logout: ${username}`);
      io.emit('user_status', {
        username,
        isOnline: false,
        activeUsers: Object.keys(activeSockets)
      });
    }
  });

  // Real-Time Messaging & Status Ticks
  socket.on('send_message', (msgData) => {
    const { sender, recipient, text, media } = msgData || {};

    if (!sender || !recipient || (!text && !media)) return;

    const isRecipientOnline = !!activeSockets[recipient];
    const initialStatus = (recipient === 'general') ? 'read' : (isRecipientOnline ? 'delivered' : 'sent');

    const messageObj = {
      id: "msg_" + Date.now() + "_" + Math.random().toString(36).substr(2, 5),
      sender,
      recipient,
      text: text || '',
      media: media || null,
      timestamp: new Date().toISOString(),
      status: initialStatus // 'sent' (single tick), 'delivered' (double tick), 'read' (blue double tick)
    };

    // Save to Disk Permanently
    dbStorage.saveMessage(messageObj);

    if (recipient === 'general') {
      io.emit('receive_message', messageObj);
    } else {
      const recipientSocketId = activeSockets[recipient];
      if (recipientSocketId) {
        io.to(recipientSocketId).emit('receive_message', messageObj);
      }
      // Send confirmation to sender
      socket.emit('receive_message', messageObj);
    }
  });

  // Real-time Mark Messages as Read (Turns Ticks Blue)
  socket.on('mark_read', (data) => {
    const { sender, recipient } = data || {};
    if (!sender || !recipient) return;

    const count = dbStorage.markMessagesAsRead(sender, recipient);

    if (count > 0) {
      // Notify sender that recipient has read their messages -> turn ticks blue in real time!
      const senderSocketId = activeSockets[sender];
      if (senderSocketId) {
        io.to(senderSocketId).emit('messages_read', { sender, recipient });
      }
    }
  });

  // WEBRTC CALL SIGNALING HANDLERS
  socket.on('call_user', (data) => {
    const { to, from, offer, callType } = data || {};
    const recipientSocketId = activeSockets[to];
    if (recipientSocketId) {
      io.to(recipientSocketId).emit('incoming_call', { from, offer, callType });
    } else {
      socket.emit('call_failed', { reason: 'User is currently offline.' });
    }
  });

  socket.on('answer_call', (data) => {
    const { to, from, answer } = data || {};
    const recipientSocketId = activeSockets[to];
    if (recipientSocketId) {
      io.to(recipientSocketId).emit('call_accepted', { from, answer });
    }
  });

  socket.on('ice_candidate', (data) => {
    const { to, candidate } = data || {};
    const recipientSocketId = activeSockets[to];
    if (recipientSocketId) {
      io.to(recipientSocketId).emit('ice_candidate', { candidate });
    }
  });

  socket.on('reject_call', (data) => {
    const { to, from } = data || {};
    const recipientSocketId = activeSockets[to];
    if (recipientSocketId) {
      io.to(recipientSocketId).emit('call_rejected', { from });
    }
  });

  socket.on('end_call', (data) => {
    const { to, from } = data || {};
    const recipientSocketId = activeSockets[to];
    if (recipientSocketId) {
      io.to(recipientSocketId).emit('call_ended', { from });
    }
  });

  // Typing Indicator
  socket.on('typing', (data) => {
    const { sender, recipient, isTyping } = data || {};
    if (!recipient) return;

    if (recipient === 'general') {
      socket.broadcast.emit('user_typing', { sender, recipient: 'general', isTyping });
    } else {
      const recipientSocketId = activeSockets[recipient];
      if (recipientSocketId) {
        io.to(recipientSocketId).emit('user_typing', { sender, recipient, isTyping });
      }
    }
  });

  // Socket Disconnection
  socket.on('disconnect', () => {
    const username = socketUsernames[socket.id];
    if (username) {
      delete activeSockets[username];
      delete socketUsernames[socket.id];
      console.log(`🔴 User Disconnected: ${username}`);

      // Broadcast offline status instantly
      io.emit('user_status', {
        username,
        isOnline: false,
        activeUsers: Object.keys(activeSockets)
      });
    }
  });
});

const PORT = process.env.PORT || 5000;
server.listen(PORT, '0.0.0.0', () => {
  console.log(`====================================================`);
  console.log(`🚀 ChatPulse Server Running & Disk Persistence Ready!`);
  console.log(`💻 PC Browser:            http://localhost:${PORT}/chat.html`);
  console.log(`📱 Phone 1 & Phone 2:     http://192.168.249.159:${PORT}/chat.html`);
  console.log(`====================================================`);
});