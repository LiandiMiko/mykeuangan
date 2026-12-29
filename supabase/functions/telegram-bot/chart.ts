// Render locally. Neither financial values nor a bot token go to a chart service.
function uint(n: number) {
  return new Uint8Array([n >>> 24, n >>> 16, n >>> 8, n]);
}
function chunk(name: string, data: Uint8Array) {
  const type = new TextEncoder().encode(name);
  let crc = -1;
  for (const part of [type,data]) for (const byte of part) {
    crc ^= byte;
    for (let k = 0; k < 8; k++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return [uint(data.length), type, data.slice(), uint(~crc)];
}

// Each column pair represents a day, oldest first. One scale for both series.
export async function cashChart(days: number[][]) {
  const w = 840, h = 420, stride = w * 3 + 1;
  const raw = new Uint8Array(h * stride);
  function rect(x: number,y: number,width: number,height: number,color: number[]) {
    for (let j = y; j < y + height; j++) {
      let p = j * stride + 1 + x * 3;
      for (let i = 0; i < width; i++) {
        raw[p++] = color[0]; raw[p++] = color[1]; raw[p++] = color[2];
      }
    }
  }
  rect(0,0,w,h,[15,23,42]);
  for (let y = 42; y <= 362; y += 80) rect(28,y,784,2,[51,65,85]);
  const peak = Math.max(1,...days.flat());
  const slot = 784 / days.length;
  const width = Math.max(2,Math.floor(slot*0.35));
  days.forEach((pair,i) => {
    const x = Math.round(28 + (i+0.12)*slot);
    pair.forEach((value,k) => {
      const size = value > 0 ? Math.max(2,Math.round(320 * value / peak)) : 0;
      rect(x + k * (width+2),362 - size,width,size,k ? [251,113,133] : [52,211,153]);
    });
    rect(x,379,width*2+2,5,i === days.length-1 ? [226,232,240] : [71,85,105]);
  });
  const stream = new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate'));
  const compressed = new Uint8Array(await new Response(stream).arrayBuffer());
  return new Blob([new Uint8Array([137,80,78,71,13,10,26,10]),
    ...chunk('IHDR',new Uint8Array([...uint(w),...uint(h),8,2,0,0,0])),
    ...chunk('IDAT',compressed),...chunk('IEND',new Uint8Array())],{type:'image/png'});
}

// Daily expense totals ordered oldest to newest, including zero-spend days.
export function outlook(days:number[], date:string, payday:number, cash:number) {
  const [y,m,d] = date.split('-').map(Number);
  const next = Date.UTC(y,m-1+Number(d>=payday),payday);
  const remaining = (next-Date.UTC(y,m-1,d))/86400000;
  const sum = (values:number[])=>values.reduce((a,b)=>a+b,0);
  const recent = sum(days.slice(-7)), previous = sum(days.slice(-14,-7));
  const active = days.slice(-29,-1).filter(n=>n>0).sort((a,b)=>a-b);
  const mid = Math.floor(active.length/2);
  const median = active.length%2 ? active[mid] : (active[mid-1]+active[mid])/2;
  const enough = days.length>=29 && active.length>=7;
  return {recent,previous,remaining,next:new Date(next).toISOString().slice(0,10),
    unusual:enough && days[days.length-1]>median*2,
    estimate:enough ? Math.round(cash-sum(days.slice(-29,-1))/28*remaining) : null};
}
