dict_keys(['build', 'issues', 'fix'])
## 1 [must-fix/visual] Chat window at a 1280-wide viewport
- problem: The floating chat window covers OpenCode's send button and the right part of the input box. The spec forbids this.
- fix: When clamping a floating window, treat the input box's rectangle (from adapter) as an exclusion zone, the same way the launcher column is treated. Clamp on every resize, not only when the window first opens. If there is no room, move the window above the input box or shrink its height.

## 2 [should-fix/visual] Eyes pinned to the top or bottom edge (eyes.js:82, 124-131)
- problem: Pinned eyes are laid out from right to left starting at content.right+80. With two people, the left one extends back into the message column and covers the code block header, including the '复制' button. The same happens in docked mode and at 1920.
- fix: Keep pinned eyes in the right gutter: stack them vertically at the edge, or shrink them to bare 22px initial circles when side by side. If the gutter is still too narrow, collapse them into one '+N' pill rather than letting them cover the message column.

## 3 [should-fix/visual] Stacked avatars everywhere (core/host.css:74; presence.css:25,28)
- problem: Each later avatar covers 32% of the one before it, so the initial on the covered avatar is cut off and can't be read. The spec puts initials on avatars precisely so people can be told apart when colours repeat, and these stacks undo that.
- fix: Draw the earlier avatar on top (row-reverse or a descending z-index), so the visible part carries the initial. Or reduce the overlap to about 15-20% and give each avatar a 1.5px ring in the surface colour. For 16px avatars, place them side by side with no overlap.

## 4 [should-fix/visual] Palette: amber and mustard in the light theme (core/palette.js:3,6,13)
- problem: Labels on amber and mustard use white text. White on #B87800 is about 3.67:1, below 4.5:1, and the eye pill, cursor name tag and avatar initials are all small text (12px/600). The code comment says 'the text on them is dark', but the code sets inkL to #ffffff, so code and comment disagree. In the light-theme screenshots, the white '小王' on the amber eye pill is clearly harder to read than '小李' on green.
- fix: Set amber and mustard to inkL '#1f1400' / '#1c1900' (dark text on amber is about 5.7:1). Or darken amber further to about #9A6400 so white text reaches 4.5:1. Separately, check every inkL for at least 4.5:1 against its own colour, not only each colour against the white background.

## 5 [should-fix/visual] Launcher in docked mode at 1280
- problem: Once the panels are docked, the launcher moves into the message column, covering the code block's '复制' button and the right edge of message content.
- fix: When panels are docked, move the launcher into the docked sidebar's header or bottom, or put it to the left of the docked sidebar but inside OpenCode's right gutter (the area outside the message column).

## 6 [nit/visual] '也在这个会话里' notice
- problem: The notice floats above the input box and covers message content when the content reaches the bottom. It also sits at almost the same height as the '↓' eye, so the bottom edge gets crowded.
- fix: Give the notice a solid background and attach it to the top edge of the input box (one piece with the input card). Or move pinned-bottom eyes up so they sit above the notice.

## 7 [nit/visual] Nickname dialog (identity.css)
- problem: The scrim is only #00000026 (15%), so the modal barely stands out from the page. Eyes, avatars and toasts behind it are still bright, and it looks unfinished. The colour row shows a dot plus '蓝' plus a highlighted swatch, which says the same thing twice. The palette swatches include pale ones (taken colours), with no explanation of what pale means.
- fix: Raise the light-theme modal scrim to about 30-40%, or add a light blur. Keep only one of '你的颜色：● 蓝' and the swatch row. If the swatch row stays, add a tooltip such as '已被小王占用' to the pale swatches.

## 8 [nit/visual] Launcher's online count
- problem: The launcher shows three avatars (我/王/李) with '4' under them. 小陈 is shown separately as a badge on the files button, so the count and the avatars don't match, and the 陈 badge at the button's bottom-left corner looks crowded.
- fix: Show all online people in the avatar stack (people in the files panel get a small folder badge). Or change the number to a total online count with a clear label.

## 9 [should-fix/spec] src/overlay/presence/presence.js (session bubbles: tx = r.right - 8 - BUBBLE - i*(BUBBLE*0.7), z-index 10-i) and header avatar stack (stackHtml in ui/avatar.js)
- problem: When two people are on the same session, the stacked bubbles and title-bar avatars cover about half of the lower avatar's initial. In the session list, 小李's「李」shows only its left half under 小王's bubble. In the title bar, 小王's「王」is half covered by 小李. Decision 1 says initials are shown everywhere because colours repeat once there are more people than colours, so an initial that can't be read defeats that. It is worst on the 18px session bubble.
- fix: Shrink the overlap so each initial stays readable (offset of at least about 0.85×size, or overlap only the ring and not the glyph). Or put the most recently arrived person on top and show the initial of the person underneath at the side. For 3 or more people, use the existing '+N' style instead of stacking deeper.

## 10 [should-fix/spec] src/overlay/ui/windows.js layout(): the squeeze (body margin-right: dockWidth) is applied while any docked window is open, including minimized ones
- problem: Minimizing a docked panel only shrinks it to its 40px title bar. The page stays pushed over by the full dock width, so a large empty strip is left on the right (380×860 at 1600×900). Minimizing a docked panel gains no room for OpenCode and looks broken.
- fix: When every docked window is minimized, release the squeeze: collapse to a narrow vertical tab or strip at the right edge (or set margin-right to that strip's width). Alternatively, take minimized docked windows out of the docked column and return them as floating title bars or launcher state.

## 11 [should-fix/spec] src/overlay/files/files.css lines 57–58 (:host([data-mobile]) .yj-fm-acts [data-act='rename'], [data-act='download'] { display:none }) together with files.js click handler (tapping a file only sets `selected`)
- problem: At phone width the file drawer shows only the delete action on each row. Download and rename are hidden, and nothing else gives access to them: tapping a file only selects it, with no menu or action sheet. Decision 6 requires per-row actions download, rename and delete, and decision 9 requires the mobile drawer to keep working.
- fix: On mobile, show a '⋯' button per row, or show the action row when a file is selected, that opens a small sheet with 下载 / 改名 / 删除. Or keep all three icons visible for the selected row only.

## 12 [nit/spec] src/overlay/eyes/eyes.js frame(): rightEdge = min(content.right + 80, sr.right - 62); several 'up'/'down' eyes are laid out leftwards from rightEdge
- problem: At 1280 width, when two or more eyes are pinned to the top or bottom edge they extend left into the message column. They cover message content and the code block's「复制」button at the top edge. Decision 3 places eyes on the right edge of the message area. At 1600 and wider they stay in the gutter.
- fix: When the gutter is too narrow for side-by-side eyes, stack them vertically along the right edge, or collapse them to initial-only pills (e.g. '李↑') so they fit in the gutter. Reserve the full nickname for the 'in' state or for hover.

## 13 [must-fix/robust] src/overlay/presence/presence.js:63 (renderPop, 在线名单弹层)
- problem: The session id that arrives from outside (peer:location.loc.sessionId) is placed into the data-go="..." attribute of the innerHTML template with no escaping at all. A crafted sessionId closes the attribute and injects tags, so script runs inside the visuhive.com page. That is the XSS that can steal the account. The XSS test passed only because the name and chat text go through esc(); this one path has no esc.
- fix: Build this row with createElement and set btn.dataset.go = sessionId. At minimum, wrap it in esc(). Better, validate sessionId, msgId and similar ids against a whitelist such as /^[\w-]{1,64}$/ in store/bus when they enter, and drop the event if they don't match.

## 14 [should-fix/robust] src/overlay/chat/chat.js:52-56,61; core/launcher.js:76; presence/presence.js:32,58-66,85,96,101,148; cursors/cursors.js:83; core/identity.js:37,41; files/files.js:47,61-62,87-94,114-139,152,175,224,232
- problem: The task requires that nicknames and chat text be shown only through textContent, with no innerHTML concatenation of user content. In practice almost every module builds a template string and assigns it to innerHTML, with esc() applied to the user content. esc() escapes & < > " correctly, and no bypass was found, apart from the case above where esc was forgotten. But the safety depends entirely on every concatenation remembering esc. The must-fix above is exactly a case where it was forgotten. Even cursors.js:83, where only the name is written, uses innerHTML = esc(p.name) rather than textContent.
- fix: Render user content with DOM construction plus textContent: a small h(tag, attrs, ...children) helper that puts strings in as text nodes, with attributes written through setAttribute/dataset. Keep innerHTML only for static templates and icons with no external data. eyes.js already does this (textContent / dataset.tip) and can serve as the model.

## 15 [should-fix/robust] src/overlay/core/adapter.js:8,22,36,90; core/palette.js:20-23; core/store.js:31-33
- problem: Remote msgId and sessionId are concatenated directly into querySelector selectors without CSS.escape. One invalid id makes the eyes module's frame function throw on every frame, about 66 errors per second, and the throw happens before all the eyes are placed, so everyone's eyes freeze. A non-numeric colorIdx makes colorStyle read PALETTE[NaN].light and throw. Nothing on the receiving side validates any of these.
- fix: Use CSS.escape(id) for every id put into a selector. Validate and normalise at store entry (peer:join/location/view/cursor): ids must match a whitelist, colorIdx must be an integer (Number.isInteger) and be taken modulo the palette size, and non-conforming events are dropped. This also blocks the must-fix above at the source.

## 16 [should-fix/robust] src/overlay/ui/windows.js clampRect / layout (default position of the chat window after the window changes size)
- problem: Windows opened at 1600×900, then the browser shrunk to 1280×800. The chat window keeps its old y and is only clamped into the viewport, with no check against the composer. It covers the right half of OpenCode's input box and the send button. The spec says not to cover OpenCode's input box and send button. The default position avoids them, but after a resize they are covered.
- fix: In layout, when a window has not been dragged by the user (or always), avoid the composer rect: if it overlaps, move the window up to composer.top-12, and shrink its height if needed. Or recompute defaultRect on resize.

## 17 [nit/robust] src/overlay/ui/windows.js layout() (mobile branch) / onMobileChange
- problem: With both files and chat open on desktop, resizing the window to 390 leaves both windows open as bottom drawers stacked at the same position. Files is hidden under chat, which contradicts 'only one open at a time'. Opening a window does close the others (open()), but switching to mobile does not.
- fix: When onMobileChange enters mobile, keep only the open window with the highest zIndex and close the rest (or minimise them).

## 18 [nit/robust] src/overlay/core/launcher.js:73-87 (peek) / chat/chat.js:34
- problem: The short preview (peek) belongs to the shared launcher toast. When the chat module is unmounted, it is not taken down. Turning chat off while a peek is showing leaves the preview on screen for up to 4.2 s, positioned against the old dock, and clicking it calls open() on a window that has already been destroyed. This conflicts with 'no trace left after turning it off'.
- fix: Have item.remove() (or chat's unmount) call hidePeek() and clear toast.onclick at the same time.

## 19 [nit/robust] src/overlay/cursors/cursors.js (cursors Map), src/overlay/eyes/eyes.js (eyes Map)
- problem: Neither module listens for peer:leave. A departed person's cursor and eye elements are only marked is-gone and stay in the Map and the DOM for good, unlike presence, which prunes bubbles. The demo has no leaves, so nothing builds up. In the real implementation, people who reconnect repeatedly or receive a new id will pile up.
- fix: Add d.on('peer:leave', ({id}) => { remove the element; delete from the Map }), and also remove the frame entries whose id is no longer in store.peers.

