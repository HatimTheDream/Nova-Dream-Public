# Working on Nova Dream 4.0

Use the directory containing `package.json` as the project root. Each row follows a user action from the screen to its source of truth.

| To change | Start here | Check the decision in | Focused test in `tests/` |
| --- | --- | --- | --- |
| Capture or plan the day | `apps/client/src/HomeToday.tsx` | `home-today-state.ts` and `task-actions.ts` | `home-today-ui.test.ts` |
| XP after completing or reopening work | `TaskFeedback.tsx` | `confirmed-xp.ts` matches journal revisions to task events | `confirmed-xp.test.ts` |
| Badges and Studio Levels | `ProfilePage.tsx` | `profile-achievements.ts` uses the full credit projection from `packages/domain/profile-progression.ts` | `profile-achievements.test.ts` |
| Plan My Day | `Assistant.tsx` | `assistant-day.ts` selects eligible titles and estimates | `home-today.test.ts` |
| Local voice input and answers | `DeviceVoice.tsx` | `local-dictation.ts`, `spoken-reply.ts` and `read-aloud.ts` | `local-voice.test.ts` |
| Agent setup and direct chat | `RecordFields.tsx`, `DirectAgentChat.tsx` | `packages/domain/agent-capabilities.ts` and `apps/service/assignments.ts` | `creator-retained-save.test.ts`, `direct-agent-chat-component.test.ts` |
| Agent settings edits | `apps/service/module-settings-actions.ts` | `apps/service/module-actions.ts` checks the active request and reviews each action | `agent-settings.test.ts`, `module-actions.test.ts` |
| Inspect a browser tab | `HostBrowserPanel.tsx` | `apps/service/host-browser.ts` checks the target, observation and current permission. `browser-snapshot.ts` indexes unambiguous references for scrolling only | `host-browser.test.ts` |
| Saved work and Library | `SearchWorkspace.tsx` and `HomeLibrary.tsx` | `search-workspace.ts` projects only while open. `library-source-index.ts` matches source kind, ID, revision and hash | `global-search-component.test.ts`, `library-source-index.test.ts` |
| Initial downloads | `App.tsx` | `preload-lazy.ts` and `workspace-warmup.ts` | `workspace-warmup.test.ts` |
| Automatic repairs | `MaintenanceDetails.tsx` | `maintenance.ts`, `conditional-reads.ts`, `api.ts` and `useWorkspace.ts` | `maintenance.test.ts` |

Unqualified source names in the table live in `apps/client/src/`.

## Follow one change through the app

For a request to switch to dark mode, the Assistant reads `settings.read` and submits only the requested field with the current revision. A change to other settings in the meantime makes that revision stale. An assignment needs Settings edit and Home read because the saved layout includes Home widgets. Changing widgets also requires Home edit. Both the original and current design must grant access. The assignment remains pending until the owner applies it. A direct chat can start a blank assignment or a reviewed brief from an exact, owner-authored message. `direct-chat-brief.ts` verifies the conversation and delivery. Never copy the provider envelope, attachments, or the whole chat into an assignment.

A lost reply is different from a rejected change. Reconcile the original action and its request ID. Never start another write to find out if the first worked.

## Preserve these boundaries

- Task events are the saved credit trail. Studio projects additional rewards from qualifying milestones. Keep imported credits separate. A receipt with missing, stale or duplicated events cannot prove a batch total.
- Device voice uses installed recognition and strictly local voices. Transcribed words become normal synced drafts. Only the owner sends them. End, a hidden surface, or a different editor stops audio. A spoken answer must match the completed request. Only an explicit choice in the open voice session can listen again after a completed answer. Typing, leaving the tab, a modal, an interrupted reply or a changed owner cancels automatic listening.
- Only retry an authenticated conditional read with an inconsistent validator, once under its original timeout. The local desktop can rebuild its offline copy from an accepted snapshot. Never repair a draft or a pending write by deleting it. Diagnostic history stays in the current window.
- Home, Tasks and Inbox prepare at startup. Other code loads on demand. A repeated section can warm one additional module from a fixed list. A session hint contains the workspace identity, route and a counter capped at two. Data Saver skips the optional download.
- The production build shares React bindings in `vite.config.ts`. Preserve module identity and lazy boundaries. Check the built app as well as test imports.

## Run a focused check

```sh
node --import tsx --test tests/agent-settings.test.ts tests/module-actions.test.ts
npm run typecheck
npm run build
```

For UI changes try the narrowest supported screen, keyboard-only use, an interrupted request and a return to the original draft. See [release rules](RELEASING.md) for version labels, packaging and distribution.
