import { useEffect, useState } from 'react';
import { useAuth } from '../store/AuthContext';
import { useToast } from '../store/ToastContext';
import useNotificationSound from './useNotificationSound';
import { getAccessToken, refreshAccessToken } from '../api/axios';

// Minimum gap between token-refresh attempts after the server rejects the socket.
const AUTH_RETRY_MS = 10000;

export function useSocket() {
  const { user, activeRole, token } = useAuth();
  const { showToast } = useToast();
  const { playNotification, playAlert } = useNotificationSound();
  const [socket, setSocket] = useState(null);

  // Only (re)create the socket when a token first becomes available, not every
  // time the 15-minute access token is rotated: the auth callback below always
  // reads the current token on each (re)connect.
  const hasToken = Boolean(getAccessToken(activeRole) || token);

  useEffect(() => {
    let socketInstance;
    let cancelled = false;
    let retryTimer;
    let lastAuthRetry = 0;

    if (user?.role && hasToken) {
      import('socket.io-client').then(({ io }) => {
        if (cancelled) return;
        const rawUrl = import.meta.env.VITE_API_URL || '/api';
        const socketUrl = rawUrl.replace(/\/api\/?$/, '');

        socketInstance = io(socketUrl, {
          withCredentials: true,
          transports: ['websocket', 'polling'],
          // Called on every connect and reconnect, so a reconnect after the
          // access token expired sends the latest token instead of the one
          // captured when the page loaded.
          auth: (cb) => cb({ token: getAccessToken(activeRole) || token }),
        });

        // The server rejects expired tokens with "Authentication error". After a
        // middleware rejection socket.io does not retry on its own, so refresh
        // the token and reconnect (rate-limited to avoid a tight loop).
        socketInstance.on('connect_error', (err) => {
          if (cancelled || socketInstance.active) return;
          if (err?.message !== 'Authentication error') return;
          const wait = Math.max(0, lastAuthRetry + AUTH_RETRY_MS - Date.now());
          clearTimeout(retryTimer);
          retryTimer = setTimeout(async () => {
            lastAuthRetry = Date.now();
            try {
              await refreshAccessToken(activeRole);
            } catch {
              // Refresh token is gone too; the next API call will send the user to login.
              return;
            }
            if (!cancelled) socketInstance.connect();
          }, wait);
        });

        socketInstance.on('notification', (data) => {
          showToast(data.message || data.title || 'New Notification', 'info');
          if (data.type === 'alert') playAlert();
          else playNotification();
          window.dispatchEvent(new CustomEvent('app_notification', { detail: data }));
        });

        socketInstance.on('branches_updated', () => {
          window.dispatchEvent(new CustomEvent('branches_updated'));
        });

        setSocket(socketInstance);
      });
    }
    return () => {
      cancelled = true;
      clearTimeout(retryTimer);
      if (socketInstance) {
        socketInstance.disconnect();
      }
    };
  // `token` is read through the auth callback; it is intentionally not a dependency.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, activeRole, hasToken, playNotification, playAlert, showToast]);

  return socket;
}
