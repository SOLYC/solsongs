// Khach noi thay vi go trong khung chat: gioi han dung chung cho trinh duyet (src/web/useMic.ts) va worker (src/worker/hear.ts).
/** Giay toi da moi lan noi: cau hoi thuong, va khi ke ky niem. */
export const HEAR_SEC = {ask: 60, story: 120};
/** 2 phut, ke ca may khong chiu thu o muc nen thap (Safari). */
export const HEAR_MAX_BYTES = 4_000_000;
