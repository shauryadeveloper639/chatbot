/* ==========================================================================
   CHATPULSE PERMANENT DISK STORAGE MODULE (WITH ENHANCED PROFILE & SECURITY)
   ========================================================================== */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DB_DIR = path.join(__dirname, 'data');
const DB_FILE = path.join(DB_DIR, 'chatpulse_db.json');

// Ensure data directory exists
if (!fs.existsSync(DB_DIR)) {
  fs.mkdirSync(DB_DIR, { recursive: true });
}

// SHA-256 Password Hasher
function hashPassword(plainPassword) {
  if (!plainPassword) return '';
  return crypto.createHash('sha256').update(plainPassword).digest('hex');
}

// Initial Database Template
const defaultDbData = {
  users: {
    alex: {
      username: "alex",
      passwordHash: hashPassword("password123"),
      name: "Alex Rivera",
      phone: "+1 (555) 234-5678",
      email: "alex.rivera@chatpulse.io",
      avatar: "https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=150&auto=format&fit=crop&q=80",
      statusMessage: "Hey there! Available for quick chat. 💬",
      role: "UX Designer",
      createdAt: "2026-08-01T10:00:00.000Z"
    },
    sarah: {
      username: "sarah",
      passwordHash: hashPassword("password123"),
      name: "Sarah Jenkins",
      phone: "+1 (555) 876-5432",
      email: "sarah.jenkins@chatpulse.io",
      avatar: "https://images.unsplash.com/photo-1494790108377-be9c29b29330?w=150&auto=format&fit=crop&q=80",
      statusMessage: "Coding away! 💻 Send me a ping.",
      role: "Frontend Developer",
      createdAt: "2026-08-02T10:00:00.000Z"
    },
    david: {
      username: "david",
      passwordHash: hashPassword("password123"),
      name: "David Chen",
      phone: "+1 (555) 345-6789",
      email: "david.chen@chatpulse.io",
      avatar: "https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=150&auto=format&fit=crop&q=80",
      statusMessage: "Building awesome web apps 🚀",
      role: "Fullstack Dev",
      createdAt: "2026-08-05T10:00:00.000Z"
    }
  },
  messages: [
    {
      id: "msg_init_1",
      sender: "sarah",
      recipient: "general",
      text: "Welcome to ChatPulse! 👋 All message histories and profiles are saved securely.",
      media: null,
      timestamp: new Date(Date.now() - 3600000).toISOString(),
      status: "read"
    },
    {
      id: "msg_init_2",
      sender: "alex",
      recipient: "sarah",
      text: "Hey Sarah! Check out our new custom DP upload and profile drawer 📸",
      media: null,
      timestamp: new Date(Date.now() - 1800000).toISOString(),
      status: "read"
    }
  ]
};

// Read Database from Disk
function readDb() {
  try {
    if (!fs.existsSync(DB_FILE)) {
      writeDb(defaultDbData);
      return defaultDbData;
    }
    const raw = fs.readFileSync(DB_FILE, 'utf8');
    const data = JSON.parse(raw);
    if (!data.users) data.users = defaultDbData.users;
    if (!data.messages) data.messages = defaultDbData.messages;
    return data;
  } catch (err) {
    console.error('Error reading database file:', err);
    return defaultDbData;
  }
}

// Write Database to Disk
function writeDb(data) {
  try {
    fs.writeFileSync(DB_FILE, JSON.stringify(data, null, 2), 'utf8');
  } catch (err) {
    console.error('Error writing to database file:', err);
  }
}

// Module API Interface
module.exports = {
  hashPassword,

  getUsers: () => {
    const db = readDb();
    return db.users;
  },

  getUser: (username) => {
    const db = readDb();
    if (!username) return null;
    return db.users[username.toLowerCase().trim()];
  },

  saveUser: (userObj) => {
    const db = readDb();
    const cleanUsername = userObj.username.toLowerCase().trim();
    db.users[cleanUsername] = userObj;
    writeDb(db);
    return userObj;
  },

  getMessages: (user1, user2, channel) => {
    const db = readDb();
    if (channel === 'general') {
      return db.messages.filter(m => m.recipient === 'general');
    }
    if (user1 && user2) {
      return db.messages.filter(
        m => (m.sender === user1 && m.recipient === user2) || (m.sender === user2 && m.recipient === user1)
      );
    }
    return [];
  },

  saveMessage: (msgObj) => {
    const db = readDb();
    db.messages.push(msgObj);
    writeDb(db);
    return msgObj;
  },

  markMessagesAsRead: (sender, recipient) => {
    const db = readDb();
    let updatedCount = 0;

    db.messages.forEach(m => {
      if (m.sender === sender && m.recipient === recipient && m.status !== 'read') {
        m.status = 'read';
        updatedCount++;
      }
    });

    if (updatedCount > 0) {
      writeDb(db);
    }
    return updatedCount;
  }
};
