import { Buffer } from 'buffer';
if (!window.Buffer) window.Buffer = Buffer;
if (!window.global) window.global = globalThis;
if (!window.process) window.process = { env: {} };
import './main.js';
export * from './app.js';
