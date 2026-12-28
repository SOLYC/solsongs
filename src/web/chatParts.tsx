// Dung chung cho Tro chuyen (Chat.tsx) va Ho tro (Support.tsx).
export const ICON_CHAT = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z" />
    <path d="M9 11v2M12 9.5v5M15 11v2" />
  </svg>
);

export const hhmm = (t: number) => {
  const d = new Date(t);
  const hm = d.toLocaleTimeString('vi-VN', {hour: '2-digit', minute: '2-digit'});
  return d.toDateString() === new Date().toDateString() ? hm : `${d.toLocaleDateString('vi-VN', {day: '2-digit', month: '2-digit'})} ${hm}`;
};
