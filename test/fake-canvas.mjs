// What the stand-in draws on the canvas, and what the tests check against: a checkout screen with real
// words and a poster, as an agent would write them. The checkout comes in parts, the way an agent
// is told to draw: the ground first, then one visible group at a time.

const STYLE = `<style>
  :root { --paper: #faf6ef; --ink: #211c17; --dim: #6f655a; --line: #e3dacb; --accent: #b4492c; --okay: #2f6b45; }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--paper); color: var(--ink); font: 15px/1.4 'Segoe UI', system-ui, sans-serif; }
  header { display: flex; align-items: center; gap: 12px; padding: 20px 20px 12px; }
  header svg { flex: none; }
  h1 { margin: 0; font-size: 22px; font-weight: 650; letter-spacing: -0.01em; }
  .step { margin-left: auto; color: var(--dim); font-size: 13px; }
  .bar { height: 3px; margin: 0 20px 4px; background: var(--line); }
  .bar i { display: block; width: 66%; height: 100%; background: var(--ink); }
  main { padding: 0 20px; }
  h2 { margin: 18px 0 8px; font-size: 12px; font-weight: 600; letter-spacing: 0.06em; text-transform: uppercase; color: var(--dim); }
  ul { list-style: none; margin: 0; padding: 0; border-top: 1px solid var(--line); }
  li { display: flex; align-items: baseline; gap: 10px; padding: 10px 0; border-bottom: 1px solid var(--line); }
  li .qty { width: 28px; color: var(--dim); }
  li .price { margin-left: auto; font-variant-numeric: tabular-nums; }
  .options { display: grid; gap: 8px; }
  .options label { display: flex; align-items: center; gap: 10px; padding: 12px; border: 1px solid var(--line); border-radius: 6px; background: #fffdf9; }
  .options label.on { border-color: var(--ink); }
  .options small { display: block; color: var(--dim); font-size: 13px; }
  .options b { margin-left: auto; font-weight: 600; }
  .promo { display: flex; gap: 8px; margin-top: 16px; }
  .promo input { flex: 1; min-width: 0; height: 44px; padding: 0 12px; border: 1px solid var(--line); border-radius: 6px; background: #fffdf9; font: inherit; }
  .promo button { height: 44px; padding: 0 16px; border: 1px solid var(--ink); border-radius: 6px; background: transparent; color: var(--ink); font: inherit; }
  dl { margin: 16px 0 0; display: grid; grid-template-columns: 1fr auto; gap: 6px 12px; }
  dt { color: var(--dim); }
  dd { margin: 0; text-align: right; font-variant-numeric: tabular-nums; }
  dt.total, dd.total { padding-top: 10px; border-top: 1px solid var(--ink); color: var(--ink); font-weight: 650; font-size: 17px; }
  .free { color: var(--okay); }
  .pay { position: absolute; left: 20px; right: 20px; bottom: 28px; }
  .pay button { width: 100%; height: 52px; border: 0; border-radius: 6px; background: var(--accent); color: #fff; font: inherit; font-size: 16px; font-weight: 600; }
  .pay button:hover { background: #9a3b21; }
  .pay p { margin: 10px 0 0; text-align: center; color: var(--dim); font-size: 12px; }
  @media (max-width: 340px) { h1 { font-size: 19px; } .step { display: none; } }
</style>`

export const CHECKOUT_GROUND = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Checkout</title>${STYLE}</head>
<body>
<header>
  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#211c17" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5l-7 7 7 7"/></svg>
  <h1>Checkout</h1>
  <span class="step">Step 2 of 3</span>
</header>
<div class="bar"><i></i></div>
<main></main>
</body></html>`

export const CHECKOUT_GROUPS = [
  `<h2>Your order</h2>
<ul>
  <li><span class="qty">2 x</span><span>Sourdough loaf, 800 g</span><span class="price">€9.80</span></li>
  <li><span class="qty">1 x</span><span>Cardamom buns, box of 6</span><span class="price">€7.50</span></li>
  <li><span class="qty">1 x</span><span>Oat flat white, large</span><span class="price">€4.20</span></li>
</ul>`,
  `<h2>Delivery</h2>
<div class="options">
  <label class="on"><input type="radio" name="d" checked><span>Tomorrow, 7:00 to 9:00<small>To your door, Harbour Street 12</small></span><b class="free">Free</b></label>
  <label><input type="radio" name="d"><span>Pick up at the bakery<small>Ready in 20 minutes</small></span><b>€0.00</b></label>
</div>
<div class="promo"><input type="text" placeholder="Promo code" value=""><button type="button">Apply</button></div>`,
  `<dl>
  <dt>Subtotal</dt><dd>€21.50</dd>
  <dt>Delivery</dt><dd class="free">Free</dd>
  <dt>VAT included</dt><dd>€1.41</dd>
  <dt class="total">Total</dt><dd class="total">€21.50</dd>
</dl>
<div class="pay"><button type="button">Place order</button><p>Payments are encrypted. You can cancel until 18:00 today.</p></div>`,
]

export const CHECKOUT = CHECKOUT_GROUND.replace('<main></main>', `<main>${CHECKOUT_GROUPS.join('\n')}</main>`)

export const POSTER = `<!doctype html><html lang="en"><head><meta charset="utf-8"><style>
  :root { --ink: #14231c; --leaf: #e8d9a8; --sun: #d9573b; --paper: #f4ecd6; }
  * { box-sizing: border-box; }
  body { margin: 0; width: 600px; height: 800px; background: var(--paper); color: var(--ink); font-family: Georgia, 'Times New Roman', serif; display: grid; grid-template-rows: 390px 1fr auto; }
  .art { background: var(--leaf); position: relative; overflow: hidden; }
  .art svg { position: absolute; inset: 0; width: 100%; height: 100%; }
  .kicker { position: absolute; left: 36px; top: 32px; font: 600 14px/1 'Segoe UI', system-ui, sans-serif; letter-spacing: 0.22em; text-transform: uppercase; }
  .title { padding: 28px 36px 0; }
  h1 { margin: 0; font-size: 80px; line-height: 0.92; font-weight: 700; letter-spacing: -0.03em; }
  h1 em { color: var(--sun); font-style: italic; }
  .title p { margin: 18px 0 0; max-width: 420px; font: 18px/1.45 'Segoe UI', system-ui, sans-serif; }
  footer { display: grid; grid-template-columns: repeat(3, 1fr); border-top: 2px solid var(--ink); margin: 0 36px 32px; padding-top: 14px; font: 14px/1.4 'Segoe UI', system-ui, sans-serif; }
  footer b { display: block; font-size: 12px; letter-spacing: 0.12em; text-transform: uppercase; margin-bottom: 4px; }
</style></head><body>
<div class="art">
  <svg viewBox="0 0 600 390" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <circle cx="430" cy="190" r="118" fill="#d9573b"/>
    <path d="M0 330 C120 250 220 300 330 270 C440 240 520 300 600 260 L600 430 L0 430 Z" fill="#14231c"/>
    <path d="M0 380 C140 330 260 380 380 350 C480 326 540 360 600 340 L600 430 L0 430 Z" fill="#2f4a3b"/>
    <g fill="#f4ecd6"><rect x="70" y="238" width="10" height="70"/><rect x="92" y="262" width="10" height="46"/><rect x="114" y="226" width="10" height="82"/></g>
  </svg>
  <span class="kicker">Harbour Street Studios</span>
</div>
<div class="title">
  <h1>Open <em>Studio</em> Weekend</h1>
  <p>Twenty-two painters, potters and printmakers open their doors. Come in, watch the work, take something home.</p>
</div>
<footer>
  <div><b>When</b>14 and 15 June<br>11:00 to 18:00</div>
  <div><b>Where</b>Harbour Street 12<br>Old Dock, ground floor</div>
  <div><b>Free</b>No tickets<br>Coffee at the door</div>
</footer>
</body></html>`
