// Sandboxed preload: only 'electron' may be imported at runtime. Everything
// else (shared allow-list, api factory) is bundled in by electron-vite.
import { contextBridge, ipcRenderer } from 'electron';
import { createApi } from './api';

contextBridge.exposeInMainWorld('api', createApi(ipcRenderer));
