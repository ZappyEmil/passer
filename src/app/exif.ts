/** Only what we need from a JPEG's EXIF: the 35 mm equivalent focal length. Nothing else is read or kept. */
export function focal35(buf: ArrayBuffer): number | undefined {
  const v = new DataView(buf);
  if (v.byteLength < 12 || v.getUint16(0) !== 0xffd8) return;
  let o = 2;
  while (o + 4 < v.byteLength) {
    const tag = v.getUint16(o), len = v.getUint16(o + 2);
    if ((tag & 0xff00) !== 0xff00) return;
    if (tag === 0xffe1 && v.getUint32(o + 4) === 0x45786966) {
      const t = o + 10, le = v.getUint16(t) === 0x4949;
      const u16 = (p: number) => v.getUint16(p, le), u32 = (p: number) => v.getUint32(p, le);
      const dir = (p: number, want: number): number | undefined => {
        if (p + 2 > v.byteLength) return;
        for (let i = 0, n = u16(p); i < n; i++) {
          const e = p + 2 + i * 12;
          if (e + 12 > v.byteLength) return;
          if (u16(e) === want) return u16(e + 2) === 3 ? u16(e + 8) : u32(e + 8);
        }
      };
      const sub = dir(t + u32(t + 4), 0x8769);
      const f = sub === undefined ? undefined : dir(t + sub, 0xa405);
      return f && f > 8 && f < 400 ? f : undefined;
    }
    if (tag === 0xffda) return;
    o += 2 + len;
  }
}
