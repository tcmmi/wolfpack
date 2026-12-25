// What the made-up team of acme.mjs has on its canvas: the poster for the door of Build Night, a
// house at night with a window for each team, and the event page on a phone.
const LIT = [2, 5, 7, 11, 13, 14, 16, 20, 21, 25, 27, 28, 32, 34, 35, 38, 41, 43, 46]
const windows = Array.from({ length: 48 }, (_, i) => `<rect x="${24 + (i % 6) * 34}" y="${24 + Math.floor(i / 6) * 34}" width="24" height="24" fill="${LIT.includes(i) ? '#d3f64b' : '#23261c'}"/>`).join('')

const poster = `<style>
  body { margin: 0; background: #d3f64b; color: #10120c; font-family: Bahnschrift, 'Segoe UI', sans-serif; }
  h1 { position: absolute; left: 28px; top: 20px; margin: 0; font-size: 158px; line-height: 126px; font-weight: 700; font-stretch: 75%; letter-spacing: -5px; }
  .house { position: absolute; right: 0; bottom: 0; width: 242px; height: 318px; background: #10120c; }
  .when { position: absolute; left: 32px; bottom: 214px; margin: 0; font-size: 34px; line-height: 38px; font-weight: 600; font-stretch: 75%; }
  .facts { position: absolute; left: 32px; bottom: 30px; margin: 0; width: 180px; font-size: 17px; line-height: 23px; font-weight: 500; }
</style>`
const posterBody = `<h1>BUILD<br>NIGHT</h1>
<p class="when">29 November<br>Stockholm</p>
<p class="facts">48 teams, one night.<br>Doors at six, demos at sunrise.<br>Bring an idea, leave with a product.</p>
<div class="house"><svg width="242" height="318" viewBox="0 0 242 318">${windows}</svg></div>`

const phone = `<style>
  body { margin: 0; background: #0b0c0a; color: #f3f5ea; font: 17px/1.5 'Segoe UI', sans-serif; }
  img { display: block; width: 100%; }
  main { padding: 26px 24px; }
  h1 { margin: 0 0 10px; font-size: 38px; line-height: 42px; font-weight: 700; letter-spacing: -1px; }
  p { margin: 0 0 22px; color: #b9bdab; }
  dl { display: grid; grid-template-columns: 84px 1fr; gap: 10px 0; margin: 0 0 26px; padding: 18px 0; border-top: 1px solid #2c2f26; border-bottom: 1px solid #2c2f26; }
  dt { color: #8d917f; } dd { margin: 0; }
  button { width: 100%; height: 56px; border: 0; border-radius: 10px; background: #d3f64b; color: #10120c; font: 600 18px 'Segoe UI', sans-serif; }
</style>`
const phoneBody = (banner) => `<img src="${banner}" alt="Build Night">
<main><h1>One night.<br>Real prizes.</h1>
<p>Come with a team or find one before you arrive, and show what you built at sunrise.</p>
<dl><dt>When</dt><dd>29 November, 18:00</dd><dt>Where</dt><dd>Stockholm</dd><dt>Teams</dt><dd>48</dd></dl>
<button type="button">Join with a team</button></main>`

// banner is the picture on the page, as a data: address.
export const board = (banner) => [
  { title: 'Poster for the door', w: 480, h: 680, x: 0, y: 0, head: poster, body: posterBody },
  { title: 'Event page on a phone', w: 390, h: 760, x: 560, y: 0, head: phone, body: phoneBody(banner) },
]
