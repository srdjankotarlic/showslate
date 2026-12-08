# ShowSlate 0.12.0 Beta 9

I’m Srdjan Kotarlic. ShowSlate is my hobby project for experimenting with live production workflows inspired by OBS Studio and Resolume Arena. It brings together layered scenes, Preview/Program switching, recording, room displays and event cues.

This is an unfinished public beta. I’m sharing the program and code so we can test and improve it together. Try it off-air and tell me what breaks, what is confusing and what you expected to happen. Include your version, operating system, media and display setup, and steps I can repeat. [Report an issue](https://github.com/srdjankotarlic/showslate/issues/new?template=bug_report.yml) · [Share feedback](https://github.com/srdjankotarlic/showslate/discussions) · [Contribute code](https://github.com/srdjankotarlic/showslate/blob/main/CONTRIBUTING.md)

Beta 9 comes from a full show run-through from the point of view of a video engineer and director: rundown, GO, timer, presenter messages, blackout, lower thirds, TAKE, an Audience output window, crash recovery and relaunch.

## Changes

### Preview stays in Preview until TAKE

- Timer START/PAUSE, RESET, ±time, duration and mode changes update only the Program timer. Before this release, a mouse START or a Stream Deck/HTTP/OSC timer command also sent every unfinished Preview scene edit to Program.
- The Space, R and arrow keys now control the Program timer. Before, they changed only the Preview copy, so Program, Confidence and Timer screens did not start.
- Presenter messages sent from the controller now reach Program. Messages, lower thirds, text and output display options go live without taking Preview edits with them.
- GO NEXT on a cue without linked content advances the cue, timer and lower third only. Preview edits wait for TAKE.

### Room screens

- On an Audience route, presenter messages appear only while a timer is on screen. A "WRAP UP" message never covers slides, video or a logo. The Program monitor shows such a message dimmed as presenter-only.
- Skipping, deleting, reordering, editing or importing rundown items updates Confidence and Door Agenda screens immediately, so they never show a removed or skipped cue as NEXT.

### Rundown

- Deleting a row above the LIVE cue keeps LIVE on the correct cue. Before, LIVE moved to the next row and the following GO skipped an item.
- The LIVE cue cannot be deleted or skipped while it is on air. The live lock now also protects deleting rows.

### Reliability

- Only one ShowSlate instance runs per profile. Launching it again focuses the window that is already open instead of starting a second controller on the same show file, ports and outputs.
- A crashed output window reloads automatically with the current Program state (at most three times per minute) and shows a notice to the operator.
- Migration of legacy ProTimer data runs only once. It no longer copies back deleted media or backups at every launch and no longer merges old files into the existing Local Storage database.
- The log no longer repeats a "Render frame was disposed" error every three seconds.
- `minimatch` is pinned to 11.0.12 for new npm audit advisories.

## Downloads

- [Apple Silicon Mac DMG](https://github.com/srdjankotarlic/showslate/releases/download/v0.12.0-beta.9/ShowSlate-0.12.0-beta.9-arm64.dmg)
- [Experimental Windows x64 Setup](https://github.com/srdjankotarlic/showslate/releases/download/v0.12.0-beta.9/ShowSlate-Setup-0.12.0-beta.9.exe)
- [Experimental Windows portable](https://github.com/srdjankotarlic/showslate/releases/download/v0.12.0-beta.9/ShowSlate-0.12.0-beta.9-portable.exe)
- [SHA-256 checksums](https://github.com/srdjankotarlic/showslate/releases/download/v0.12.0-beta.9/SHA256SUMS.txt)

GitHub’s **Source code** ZIP and TAR.GZ archives will not install ShowSlate. [Beta 8](https://github.com/srdjankotarlic/showslate/releases/tag/v0.12.0-beta.8) remains available for rollback.

Mac packages use ad-hoc signing. Windows physical hardware, UVC capture devices, venue LED/projector chains and sustained 4K60 still need separate testing.

The December 8 run-through used an HP E24u G5 monitor and generated media. The full source smoke passed 338 checks. Module and hidden renderer suites passed, including new regressions for each change above. Each new regression fails on the beta 8 controller.
