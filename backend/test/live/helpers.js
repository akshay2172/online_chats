// Live E2E helpers: real HTTP, real Socket.IO, real MongoDB (QA database only).
const { io } = require('socket.io-client');

const BASE = process.env.LIVE_BASE_URL || 'http://127.0.0.1:3101';
const ORIGIN = process.env.LIVE_ORIGIN || 'http://localhost:3000';
const MONGO = process.env.LIVE_MONGO_URI || 'mongodb://localhost:27017/db_user_qa';

class HttpClient {
  constructor() {
    this.cookies = {};
  }

  cookieHeader() {
    return Object.entries(this.cookies)
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');
  }

  async request(path, { method = 'GET', body, headers = {} } = {}) {
    const cookie = this.cookieHeader();
    const res = await fetch(BASE + path, {
      method,
      headers: {
        'content-type': 'application/json',
        origin: ORIGIN,
        ...(cookie ? { cookie } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

    const setCookies = typeof res.headers.getSetCookie === 'function'
      ? res.headers.getSetCookie()
      : (res.headers.raw?.()['set-cookie'] || []);
    for (const raw of setCookies) {
      const pair = raw.split(';')[0];
      const index = pair.indexOf('=');
      if (index < 0) continue;
      const name = pair.slice(0, index);
      const value = pair.slice(index + 1);
      if (!value || /Expires=Thu, 01 Jan 1970/i.test(raw)) delete this.cookies[name];
      else this.cookies[name] = value;
    }

    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = text;
    }
    return { status: res.status, data };
  }

  get(path) {
    return this.request(path);
  }

  post(path, body) {
    return this.request(path, { method: 'POST', body });
  }

  patch(path, body) {
    return this.request(path, { method: 'PATCH', body });
  }

  delete(path, body) {
    return this.request(path, { method: 'DELETE', body });
  }
}

async function signup(client, username, email, password = 'Passw0rd!2345') {
  return client.post('/api/auth/signup', {
    username,
    email,
    password,
    gender: 'other',
    country: 'QA',
  });
}

async function login(client, email, password = 'Passw0rd!2345') {
  return client.post('/api/auth/login', { email, password });
}

class LiveSocket {
  constructor(token, registered = false) {
    this.token = token;
    this.events = [];
    this.socket = io(BASE, {
      transports: ['websocket'],
      auth: { ...(token ? { token } : {}), ...(registered ? { registered: true } : {}) },
      extraHeaders: { Origin: ORIGIN },
      reconnection: false,
      forceNew: true,
    });
    this.socket.onAny((event, ...args) => {
      this.events.push({ event, payload: args[0] });
    });
  }

  static async connect(token, registered = false) {
    const wrapper = new LiveSocket(token, registered);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('socket connect timeout')), 8000);
      wrapper.socket.once('connect', () => {
        clearTimeout(timer);
        resolve();
      });
      wrapper.socket.once('connect_error', (error) => {
        clearTimeout(timer);
        reject(error);
      });
    });
    return wrapper;
  }

  emit(event, data) {
    this.socket.emit(event, data);
  }

  async emitAck(event, data, timeoutMs = 8000) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`ack timeout for ${event}`)), timeoutMs);
      this.socket.emit(event, data, (response) => {
        clearTimeout(timer);
        resolve(response);
      });
    });
  }

  /** Wait for an event that has not been consumed yet, or for a future one. */
  waitFor(event, { timeout = 8000, predicate = () => true } = {}) {
    const bufferedIndex = this.events.findIndex(
      (entry) => entry.event === event && predicate(entry.payload),
    );
    if (bufferedIndex >= 0) {
      const [entry] = this.events.splice(bufferedIndex, 1);
      return Promise.resolve(entry.payload);
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.socket.off(event, handler);
        const recent = this.events.slice(-6).map((e) => `${e.event}:${JSON.stringify(e.payload)}`).join(' | ');
        reject(new Error(`timeout waiting for ${event}. Recent events: ${recent}`));
      }, timeout);
      const handler = (payload) => {
        if (!predicate(payload)) return;
        clearTimeout(timer);
        this.socket.off(event, handler);
        resolve(payload);
      };
      this.socket.on(event, handler);
    });
  }

  /** Wait for the event, but fail fast with the server error message instead of timing out. */
  expect(event, { timeout = 8000, predicate = () => true } = {}) {
    const bufferedIndex = this.events.findIndex(
      (entry) => entry.event === event && predicate(entry.payload),
    );
    if (bufferedIndex >= 0) {
      const [entry] = this.events.splice(bufferedIndex, 1);
      return Promise.resolve(entry.payload);
    }
    return new Promise((resolve, reject) => {
      const cleanup = () => {
        clearTimeout(timer);
        this.socket.off(event, onEvent);
        this.socket.off('error', onError);
      };
      const timer = setTimeout(() => {
        cleanup();
        const recent = this.events.slice(-6).map((e) => `${e.event}:${JSON.stringify(e.payload)}`).join(' | ');
        reject(new Error(`timeout waiting for ${event}. Recent events: ${recent}`));
      }, timeout);
      const onEvent = (payload) => {
        if (!predicate(payload)) return;
        cleanup();
        resolve(payload);
      };
      const onError = (payload) => {
        cleanup();
        reject(new Error(`server rejected with: ${JSON.stringify(payload)}`));
      };
      this.socket.on(event, onEvent);
      this.socket.on('error', onError);
    });
  }

  clear() {
    this.events = [];
  }

  has(event) {
    return this.events.some((entry) => entry.event === event);
  }

  async join(room) {
    this.emit('joinRoom', { room });
    const joined = await this.waitFor('roomJoined', { predicate: (p) => p && p.room === room });
    return joined;
  }

  disconnect() {
    this.socket.disconnect();
  }
}

function uniqueName(prefix) {
  return `${prefix}${Date.now().toString(36)}${Math.floor(Math.random() * 1000)}`.slice(0, 20);
}

module.exports = {
  BASE,
  MONGO,
  HttpClient,
  LiveSocket,
  signup,
  login,
  uniqueName,
};
