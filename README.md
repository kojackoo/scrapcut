# Scrapcut

A simple photo editor and video editor in one page. It runs in your browser, and your files never leave your computer.

## Use it

**[Open Scrapcut](https://kojackoo.github.io/scrapcut/)** in your browser. There is nothing to install.

To use it offline, download this folder and double-click `index.html`.

**Photo**

- Layers with opacity, 16 blend modes, move, resize, turn, merge
- Select by rectangle, oval, lasso, corners, colour or brush, with soft edges
- Paint with a brush, pencil, eraser, fill, gradient and colour picker
- Retouch: remove spot, clone, smudge, blur, sharpen, lighten, darken, more or less colour, red eye
- 14 colour sliders, 54 effects, text, 8 shapes, crop, resize, clear a plain background
- Save as PNG or JPG

**Video**

- Trim, split, reorder, speed, volume, fades, freeze frame, split off sound
- A second track on top, with size, angle, opacity, blend and green screen
- The same 54 effects and 14 colour sliders, plus 20 transitions and 6 camera moves
- Text with fonts, outlines, backgrounds and 8 animations
- Save as MP4 or WebM

**Both together:** send an edited photo to the timeline, or pull a video frame into the photo editor.

| Key (Video) | Does |
|---|---|
| Space | Play or pause |
| S | Split |
| Left / Right | One frame (hold Shift for one second) |
| Delete | Remove the selected clip |
| Ctrl or Cmd + Z | Undo (add Shift to redo) |

## Good to know

- Saving a video takes about as long as the video lasts, and the tab must stay open.
- Projects are not saved yet. Closing the tab loses your edits.
- Photos larger than 4096 pixels are scaled down when opened.
- "Cut out" clears similar colours. It does not recognise people or objects.
- Which video files open depends on your browser.

## Ideas for later

Saving projects, faster video export, keyframes, playing clips backwards, voice recording, curves, a pen tool, layer masks, PSD files.

Not planned without a server or a large AI model: automatic captions, one-click person cut-out, generative fill, face and body effects.

## Help out

Plain HTML, CSS and JavaScript, with no build step. Edit a file and refresh.

- `js/effects.js`: every effect and transition. Adding one takes a single line
- `js/photo.js`: photo editor
- `js/video.js`: timeline, playback and export
- `js/common.js`: shared helpers
- `js/app.js`: tabs, shortcuts, drag and drop

Found a bug? Open an issue with your browser, what you did and what happened.

MIT licensed. The Geist font (SIL Open Font License, `fonts/`) and Lucide icons (ISC, `licenses/`) keep their own licenses.
