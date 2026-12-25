# Wolfpack design direction

Wolfpack is where a person works with a crew. The person should always know which room they are in, what the crew can do, what just changed, and what needs a decision. A new task starts with a sentence. Make that sentence easy to write, resume and send to the right people.

## The mark

One cut in the shape of a W turns a block into a wolf's head: the initial, and the glare. It is hard and straight like a blade, with every edge at a multiple of 15 degrees, and it needs no colour and no effect to be read. `shared/logo.ts` holds its lines and `scripts/brand.mjs` draws every icon from them.

- In the app it has one colour, the ink of the surface it stands on, with the W cut through and no tile behind it. Orange stays with the main action.
- On the icon and in pictures it wears its own: paper `#F2F0EA` with the W in orange `#F4511A`, on graphite `#141619`. Never a dark wolf on orange, which is a football crest.
- The name is drawn, never typed, beside the mark or under it. In a sentence it is Wolfpack, with one capital.
- Keep an ear's height clear around it. Up to 48 px the head fills its tile, and up to 32 px the W is cut bolder.

## The GitHub page

The pack in the dark. Every picture carries its own dark ground and round corners, so the page is the same on GitHub's light and dark theme.

- The hero is a row of wolves, each made of the characters the app draws that agent with, and only the W in them is lit. The one in front is the logo. The name stands under them, as wide as the pack.
- A thumbnail is the app itself: a title in drawn capitals, one line of text, then a real part of the window about as large as in the app, running off the edge. No window inside a frame, no tilt, no glow.
- The film is one request from the first word to the proof. The line above the window says who does what, and the waits go by quickly (`scripts/film.mjs`). Whoever asked for less motion gets a still.
- Whole windows stand by themselves, as wide as the page: the start page in the open, the others folded away under it.
- Nothing in the open shrinks on a phone. The wide pictures, the film and the start page have a cut of their own there, as narrow as the others, and the hero has larger names.
- Titles are lettered in the capitals of the name (`scripts/letters.mjs`). Everything a person has to read is also text in the README or in the picture's description.
- The rooms in the pictures belong to a made-up team (`test/lab/acme.mjs`). Nothing in them comes from a real computer, and no number in them is a claim.
- Orange is the W and the one button for the download. `test/page.mjs` takes the parts of the app, `scripts/page.mjs` makes the pictures.

## The frame

Give movement between rooms a steady place on the left. Keep the active room visible, with search, pinned work and a separate count of requests. Make the room list easy to narrow. Offer a compact rail for people who know the routes and a drawer when space runs out. Keep a single place for navigation history, a keyboard guide and the native window controls. The main workspace should absorb the available width.

Use near-black graphite for navigation, soft cool paper in the day and graphite at night: near-neutral greys with a breath of blue, so the work and the accent carry the colour. Orange marks primary actions. Use dark lettering on it. Amber marks a request, red a failure or wide access, green a verified result. Put a word or symbol next to every colour that means something. Named themes retain their own accents, day and night surfaces, colour strength and ASCII palettes. Keep the square look precise, with the same functional layout.

## Moments

- Open on a real composer. Put the crew's ASCII texture beside the heading, out of the way of the task. Give the folder, pack and agent choices short names. Show recent work and outstanding decisions before optional discovery. Keep drafts when leaving.
- In a room, let replies read as one conversation. Use a subtle inset for a handoff, a distinct surface for the person's words, a labelled strip for evidence and a clear choice for each approval. Make quoted work, the queue, a failed turn and a sent message recognisably different. Keep original proportions when showing pictures.
- Keep the next step, files, people, shared notes and usage close. Collapse space that has no content. In narrow rooms reveal the panel over the conversation on request. Do not squeeze a message between two fixed columns.
- Make the Library useful for both discovery and retrieval. Offer rows as well as a visual grid. Separate browsing from connecting, and preparation from sending. Keep the same distinction for flows, settings, exports and every irreversible action.
- Empty views propose one useful next step. Loading reserves the space being filled. Errors preserve the input, say what failed and offer a way forward. Finish quietly. Do not animate an idle status when motion is reduced.

## Type and use

Use system text faces, with Segoe UI Variable on Windows, and IBM Plex Mono for commands, measurements and short labels. Target 14 px for controls, 15–16 px for conversation, 12–13 px for secondary information and up to 42 px for the opening line. Keep long passages at a readable measure. Use a 4 px rhythm and small, consistent radii. Use shadow to distinguish a floating object or an input from the surface below.

Design for 480 × 320 CSS pixels at the high-zoom minimum. Grow by adding useful context and limiting line length. Prefer wrapping and local scrolling over clipped controls. Use named landmarks, real buttons, visible focus, intuitive Tab order and Escape to leave transient surfaces. Target at least 4.5:1 for text, including secondary labels. Keep focused controls visible, return focus when closing and respect reduced motion. Provide alternatives to hover, selection and right click.
