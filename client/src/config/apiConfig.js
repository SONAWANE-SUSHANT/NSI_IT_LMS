// Dynamic API URL for Local, Deployed & Network (LAN) access
export const getApiBaseUrl = () => {
  // If running in browser environment
  if (typeof window !== 'undefined') {
    const host = window.location.hostname || '';
    const isLocalHost = host === 'localhost' || host === '127.0.0.1';
    const isLanIp =
      host.startsWith('192.168.') ||
      host.startsWith('10.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
      host.endsWith('.local') ||
      /^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$/.test(host);

    // 1. Mobile or other device accessing via Local Area Network (Wi-Fi IP)
    if (isLanIp) {
      const envUrl = import.meta.env?.VITE_API_URL;
      // If VITE_API_URL is set to localhost, rewrite it to the mobile host's IP so the phone connects to PC
      if (envUrl && typeof envUrl === 'string' && (envUrl.includes('localhost') || envUrl.includes('127.0.0.1'))) {
        const rewritten = envUrl.replace(/localhost|127\.0\.0\.1/, host).trim().replace(/\/+$/, '');
        return rewritten.endsWith('/api') ? rewritten : `${rewritten}/api`;
      }
      if (envUrl && typeof envUrl === 'string' && envUrl.trim() && !envUrl.includes('localhost')) {
        const cleanUrl = envUrl.trim().replace(/\/+$/, '');
        return cleanUrl.endsWith('/api') ? cleanUrl : `${cleanUrl}/api`;
      }
      // Default to host IP on backend port 5000
      return `http://${host}:5000/api`;
    }

    // 2. Production / Cloud Deployed domains (Vercel, Render, etc.)
    if (host.includes('vercel.app') || host.includes('onrender.com')) {
      const envUrl = import.meta.env?.VITE_API_URL;
      if (envUrl && typeof envUrl === 'string' && envUrl.trim() && !envUrl.includes('localhost')) {
        const cleanUrl = envUrl.trim().replace(/\/+$/, '');
        return cleanUrl.endsWith('/api') ? cleanUrl : `${cleanUrl}/api`;
      }
      return 'https://nsi-it-lms-1.onrender.com/api';
    }

    // 2b. Local ngrok HTTPS tunnel (route via Vite dev proxy to backend port 5001)
    if (
      host.endsWith('.ngrok-free.app') ||
      host.endsWith('.ngrok-free.dev') ||
      host.endsWith('.ngrok.app') ||
      host.endsWith('.ngrok.io') ||
      host.endsWith('.ngrok.dev')
    ) {
      return '/api';
    }

    // 3. Localhost on PC
    if (isLocalHost) {
      const envUrl = import.meta.env?.VITE_API_URL;
      if (envUrl && typeof envUrl === 'string' && envUrl.trim()) {
        const cleanUrl = envUrl.trim().replace(/\/+$/, '');
        return cleanUrl.endsWith('/api') ? cleanUrl : `${cleanUrl}/api`;
      }
      return 'http://localhost:5000/api';
    }
  }

  // 4. Fallback for SSR or non-browser builds
  const envUrl = import.meta.env?.VITE_API_URL;
  if (envUrl && typeof envUrl === 'string' && envUrl.trim()) {
    const cleanUrl = envUrl.trim().replace(/\/+$/, '');
    return cleanUrl.endsWith('/api') ? cleanUrl : `${cleanUrl}/api`;
  }

  return 'http://localhost:5000/api';
};

export const API_BASE_URL = getApiBaseUrl();


