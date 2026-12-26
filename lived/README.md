# LIVED

A short game about an alien that cleans up after people. About twenty minutes, one sitting, headphones if you have them.

You are something large and soft with eight careful hands. You wake up in a fire on a small ship where everything is broken, including the crew. You know what to do.

## Play

**Play it in the browser: https://bogdan-d.github.io/slop-games/lived/**

Or build it yourself:

```sh
npm install
npm run build      # writes dist/index.html, one self-contained file: open it in a browser
npm run dev        # http://localhost:5173, rebuilds and reloads as you edit
```

| | Keyboard | Mouse / touch | Gamepad |
| --- | --- | --- | --- |
| Move | WASD or arrows | hold and point | left stick or d-pad |
| Mend | hold Space (or E) | hold the on-screen button | A |
| Hum | Q | right click or the on-screen button | X or B |

Escape pauses, M mutes. Progress is saved in the browser after each chapter. It needs WebGL 2, and it never touches the network.

## How it is made (spoilers)

<details>
<summary>Please play it first.</summary>

The creature lives through time in the opposite direction from people. Everything you do to help is, in human time, the thing that went wrong. After the ending the game shows you security footage of the night. It is not a cutscene: it is a recording of your own playthrough, run the other way.

That idea is also the architecture, and it keeps the code small:

- **People are pure functions of a clock.** Every action is a `Track` written forwards in human time (`crew.ts`). The game just runs the clock backwards, so nobody needs "walk backwards" code. On the tape, and at the very end, the same tracks run forwards.
- **Broken things are one number**, 1 as found and 0 whole. Your touch drives it down; the tape drives it up.
- **Every moment is recorded** (`record.ts`), 24 frames a second. Being seen rewinds the game by reading the recording backwards and deleting it. The tape (`tape.ts`) reads the same recording, cut around the moments that mattered.
- **Sounds are synthesised once, forwards.** While you play you hear those same buffers reversed.
- **The lullaby is a palindrome** in pitch, rhythm and harmony (`tune.ts`), so it is the one thing that sounds the same from both sides. So are the crew's names. The title is not.

Where to look: `story.ts` is the script, `rules.ts` is what the creature can do, `ship.ts` is the map (only the open spaces are listed; walls are whatever is left), and `draw/` is all the art. Pictures are drawn on three flat canvases (paint, light, glow) and combined on the GPU in `draw/post.ts`.

There are no runtime dependencies and no asset files. The fonts are EB Garamond, Jost and B612 Mono, all under the SIL Open Font License.

`dist/index.html?test` exposes the game's state as `window.lived` and leaves the clock to the caller, which lets a script play a whole chapter in milliseconds.

</details>
