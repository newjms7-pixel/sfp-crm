import { supabase } from './supabaseClient';

const VAPID_PUBLIC_KEY = import.meta.env.VITE_VAPID_PUBLIC_KEY;

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  return Uint8Array.from([...rawData].map((char) => char.charCodeAt(0)));
}

export async function subscribeDevicePush() {
  if (!VAPID_PUBLIC_KEY) {
    throw new Error('Vercel 환경변수에 VITE_VAPID_PUBLIC_KEY가 설정되지 않았습니다.');
  }
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
    throw new Error('아이폰의 경우 Safari 하단 [공유(□↑) -> 홈 화면에 추가]로 앱을 설치한 뒤 아이콘을 눌러 실행해야 알림 설정이 가능합니다.');
  }

  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    throw new Error('알림 권한이 거부되었습니다. 스마트폰 설정 -> 알림에서 허용으로 변경해 주세요.');
  }

  const registration = await navigator.serviceWorker.register('/sw.js');
  await navigator.serviceWorker.ready;

  const subscription = await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY),
  });

  const subJson = subscription.toJSON();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error('로그인이 필요합니다.');

  const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent);
  const isAndroid = /Android/.test(navigator.userAgent);
  const deviceLabel = isIOS ? 'iPhone/iPad' : isAndroid ? 'Android 스마트폰' : 'PC 브라우저';

  const { error } = await supabase.from('push_subscriptions').upsert(
    {
      user_id: user.id,
      endpoint: subJson.endpoint,
      p256dh: subJson.keys.p256dh,
      auth: subJson.keys.auth,
      device_label: deviceLabel,
    },
    { onConflict: 'endpoint' }
  );

  if (error) throw error;
  return deviceLabel;
}
