# Mobile controls

On touch devices, the scene displays controls for the active avatar's enabled input mappings in both Builder and Play. Worlds without an active avatar use the mappings on their entities. WASD and arrow keys each have a separate directional pad when mapped. Space and Shift have individual buttons when mapped. Playable avatars also expose an Interact button, and worlds with multiple avatars show a Next button for switching control.

Press and hold a letter or arrow glyph to hold that exact key at full strength. Multiple glyphs can be held together, including on the same pad. Lift or cancel a touch to release its key.

Drag from the center of a pad to hold a direction or diagonal. The default full-deflection travel is 26 CSS px. The pad and knob sizes stay unchanged. Direction strength increases smoothly with distance from the center, reaching full strength at maximum stick travel. A small dead zone filters accidental movement. WASD and arrow pads use the same configured action mappings as physical keys, including keyboard sensitivity. Physical keys retain their full input strength. Space, Shift, and the other buttons remain digital.

Release, cancel, window blur, page hiding, pointer-lock changes, and removing the controls release the virtual keys. A fresh touch also recovers a control if the browser swallowed the previous release. Touch activity requests character recovery, matching a fresh keyboard press. The controls also drive free-camera navigation. Pausing physics leaves the controls available. The controls do not depend on the Game HUD. The steering wheel in the HUD remains a visual indicator.

Two-finger drags on the scene use the same orbit input path as trackpad scrolling. Pinching uses the trackpad pinch zoom path. Fingers that start on a control are excluded from camera gestures. Mouse and trackpad input retain their existing behavior.

Character pointer capture is requested only after a primary mouse click on the scene. Touch taps and their compatibility clicks never request pointer lock, so they do not trigger the browser's cursor notice. A mouse connected to a touch device can still capture the pointer.

On screens up to 760 px wide, the mini-map starts collapsed behind the Map button so it leaves the scene available for touch gestures. Open it for navigation and close it to restore that space. Desktop displays the mini-map by default.

The implementation lives in `MobileKeyboardControls.tsx`, `mobileKeyboard.ts`, and `touchCameraGestures.ts`. Keyboard mapping and gesture regression tests cover the input paths.
