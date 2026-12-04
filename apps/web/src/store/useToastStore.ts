import { create } from 'zustand';

export type ToastTone = 'success' | 'error' | 'info' | 'warning';
export interface Toast { id: number; title: string; message?: string; tone: ToastTone }

interface ToastState {
  toasts: Toast[];
  push: (t: Omit<Toast, 'id'>) => void;
  dismiss: (id: number) => void;
}

let n = 0;
export const useToastStore = create<ToastState>((set, get) => ({
  toasts: [],
  push: (t) => {
    const id = ++n;
    set({ toasts: [...get().toasts.slice(-3), { ...t, id }] });
    setTimeout(() => get().dismiss(id), 4200);
  },
  dismiss: (id) => set({ toasts: get().toasts.filter((t) => t.id !== id) }),
}));

export const toast = {
  success: (title: string, message?: string) => useToastStore.getState().push({ title, message, tone: 'success' }),
  error: (title: string, message?: string) => useToastStore.getState().push({ title, message, tone: 'error' }),
  info: (title: string, message?: string) => useToastStore.getState().push({ title, message, tone: 'info' }),
  warning: (title: string, message?: string) => useToastStore.getState().push({ title, message, tone: 'warning' }),
};
