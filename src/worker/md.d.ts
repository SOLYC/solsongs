// Wrangler nhung file .md thanh chuoi (rules trong wrangler.jsonc).
declare module '*.md' {
  const text: string;
  export default text;
}
