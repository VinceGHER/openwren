# Changelog

## Unreleased

- OpenWren runs on Android, as a first test version: one pane at a time, the phone's Back button, swipes, hold for menus, attachments through Android's own file picker, and the mail database key in Android's key store. Updates come from the store, and AI plans are not sold in the app.
- On Android, new mail in Focused is announced with a notification, at once while OpenWren runs and about every 15 minutes when it is closed, also after the phone restarts. Tapping it opens the message, and it goes away when the message is read elsewhere. OpenWren asks for permission after the first account is added. Settings, Notifications can switch the checks while closed off, and says so when Android blocks notifications.
- Pull the message list down to check for new mail, with a finger or by scrolling past its top on a computer.
- Drop files onto a new message or a reply to attach them (computers only, up to 50 MB per file). OpenWren keeps an encrypted copy until the message is sent or the file is taken out.
- OpenWren can be the default mail app: a mailto: link clicked in a browser or another program opens a new message with its recipients, subject and text filled in. A message you were writing is kept in Drafts. Windows lists OpenWren under Settings, Default apps (#82).
- Settings, Mail has "Mark as read": when a message is opened, after it has been open for 3 seconds, or only when you mark it. With the last two, stepping through the list with the arrow keys leaves the messages you pass unread. It stays "When opened" unless you change it (#47).
- Settings, Mail can show all your own folders and labels in the folder list at all times, instead of under "More". They stay under "More" unless you change it (#80).

## 0.2.1

- In the welcome screens, using your own AI server and key is now a card beside the OpenWren AI plans, marked Free, instead of a small link below them. Choosing it leads to a button that opens Settings, AI, where you enter the server and key.

## 0.2.0

- New: OpenWren AI. Get a reply from a few words, rewrite the text you select and sum up a conversation. It is optional: 3 days free, then from $9 a month, or free with your own model server. Also new: Outlook accounts, changing an account, and a layout for narrow windows.
- After this update, a short film shows the AI features, with a button that opens their welcome screen.
- Settings, AI can show how long each answer took, to compare models. It is off unless you switch it on.
- OpenWren AI is started, paid for and managed inside the app; its sign-up, sign-in and account web pages are gone. In the welcome screens or in Settings, AI, you pick one of your mail addresses and press "Start the free trial" or "Sign in". The service mails a 6-digit code and OpenWren reads it from your inbox, so there is nothing to type; six boxes appear if the mail is slow or the address is not an account here. The card is entered on Polar's page in your browser, and the app notices by itself when that is done. Settings, AI then shows the trial's end, usage, "Manage billing", "Sign out everywhere" and "Delete account". The day before a trial ends, the sidebar says so.
- Settings, AI is simpler: one switch beside the title turns the AI features on and off, and "What may be sent" and the OpenWren AI account show less text and fewer buttons.
- The welcome screens have a step for the AI features. It says what they send and to whom, and they stay off unless you start OpenWren AI there; "Not now" leaves everything off.
- Settings, AI offers a second way to get a model: OpenWren AI, a paid service with nothing to set up ($9 a month or $99 a year, 3 days free; OpenWren AI Plus at $20 a month or $199 a year has the same features with five times the weekly usage), next to your own server and key. You choose whether the model runs in the EU or the US, and see your subscription and usage there. The rules, the masking, the preview and the list of requests work the same for both. PRIVACY.md says what the service keeps (an address, a paid flag, a token count per day) and what it does not (your text).
- A reply now shows the message you are answering as quoted text under your own, so you can shorten it, answer between its lines or remove it before sending. Before, the original was added unseen below your text. The quote is the message's text, without its pictures and layout.
- A conversation can be summarised by a model of your choice. It is off until you enter a server that speaks the OpenAI API, with your own key, in Settings, AI; the key is kept in the system keyring. Nothing is sent until you click "Summarise" above a message, and you are shown the exact text first.
- With a model entered in Settings, AI, the reply box and the composer have "Write for me": type a short note and get a draft, which you can change, discard or ask for again. Selecting text while writing offers "Shorter", "Friendlier", "More formal", "Fix spelling" or your own instruction; the suggestion is shown beside your text and replaces it only when you press "Keep". Nothing is mailed until you press Send.
- With a model entered in Settings, AI, the search box answers questions: three words or more are read as a question, shown by "Enter to ask", and asked only when you press Enter. First the question alone goes to the model, which answers with words to search for, also synonyms and other languages, and a sender or dates if you named them. The search then runs on this computer, and at most six messages go to the model, each cut to the lines around the match. The answer names its sources by number; a click opens the message. A filter such as from: or has: always searches.
- Settings, AI has "Memory": short notes about how you like your mail written and about the people you write to, such as "handles expenses". The AI adds a note itself when your instruction for a draft tells it something lasting; it comes back with the draft, in the same request, and a line under the draft shows it with "Forget". You can add, remove or forget notes, and switch the adding off. Replies, new mails and summaries take the notes into account. They are stored encrypted on this computer and are sent only with such a request, masked like the rest.
- The AI features are off until you switch them on in Settings, AI, on a page that says what they send and to whom. PRIVACY.md has a new section, "The optional AI features", and its Google section now names this one way mail text can leave your computer.
- The text shown before it is sent to a model can be changed: edit it or delete parts, and what you leave is what is sent. Pointing at a placeholder such as [NAME_1] shows what it stands for. A detail you type in yourself is masked like the rest.
- A message the rules hold back says so in one small line as soon as it opens, in place of the "Summarise" button, and its reply box has no "Write for me". "Write for me" is a switch that is remembered: while it is on, a new mail and an empty reply open with its note box, and Reply puts the cursor in it; switch it off with the same button to type as before.
- A signature with nothing in it no longer leaves a dashed line and an empty area under the text of a reply or a new mail.
- What may go to a model is limited on this computer, always: senders, domains, folders and accounts on your never-send list, mail with sign-in codes or password resets, encrypted mail and mail that carries a warning are held back; quoted history and signatures are cut, also a signature that follows a closing such as "Best regards", and every link is cut after its question mark; names of the people you have exchanged mail with, email addresses, real phone numbers, bank and card numbers are replaced by placeholders such as [NAME_1] and put back into the answer here. Settings, AI lists every request of the last 30 days with the text that was sent.
- Typing in the search box is smoother on a large mailbox: the search runs when you pause for a quarter of a second or press Enter, and a single letter no longer starts a search.
- An account can be changed in Settings, Accounts: the pencil beside it opens a form with its name, password, ports and outgoing server, and its mail, folders and place in the list stay. The address and the incoming server are the mailbox itself, so another one is still added as a new account; a Google or Microsoft account changes only its name.
- An account that cannot sync now waits longer after each failure: 30 seconds, 2 minutes, 10 minutes, then an hour between attempts. "Check now" in Settings, "Try again" in the sync status and "Sync now" retry at once; saving a draft does not restart a failing account.
- OpenWren works in a narrow window, such as half a laptop screen in a tiling window manager. Below 900 px the folder pane becomes a drawer behind a "Folders" button; below 640 px the list and the open message take turns, with a "Back" button. The smallest window width is 480 px instead of 900 px, so the window is no longer squeezed and clicks land where they should (#59).
- Outlook accounts can be added: choose Outlook in "Add account" and sign in with Microsoft in your browser. This is for Outlook.com, Hotmail, Live and Microsoft 365 addresses, which accept no password for mail. Work and school accounts may need their administrator's approval first.
- Typing a Microsoft address on the IMAP tab points to the Outlook sign-in.
- An account whose saved browser sign-in was cancelled now says so, and asks you to remove and add it again.
- Keyboard shortcuts keep working after a click into a message. Before, they stopped until you clicked somewhere else.
- On Linux, attaching and saving files opens the desktop's own file picker (through the XDG desktop portal), so a file manager chosen for file dialogs is used. OpenWren used to always show GTK's built-in picker.
- If Linux has no file dialog to offer (no desktop portal with a file chooser, and no zenity), attaching and saving files say so and name what to install, instead of doing nothing.

## 0.1.12

- A `mailto:` link in a message opens OpenWren's own composer, filled with the recipient, copy, subject and text only. It used to go to the system mail program with all its parameters, and some programs attach local files when a link asks them to.
- The phishing warnings catch more tricks: a company name anywhere in the sender name ("Service PayPal", "PayPal-Support", "PayPal Inc."), names spelt with look-alike letters ("PayPaI" with a capital i, "Micr0soft"), addresses that imitate a company's ("paypa1.com"), and companies without a logo such as Microsoft, Amazon and DHL.
- Sites on shared hosting (github.io, pages.dev and the like) are told apart, using the Public Suffix List bundled with the app.
- Senders are harder to fake as "confirmed". For Gmail, only Google's own checks count. For other providers, the server whose checks are believed is learned only from at least 50 messages, and it must have checked at least 80% of them; it used to take 5 messages and half. Settings, Accounts shows which server it is. Until an account has enough checked mail, its senders show as not confirmed and without company logos.
- Old Office files (`.doc`, `.xls`, `.ppt`) and `.rtf` files no longer open straight from mail, since they can carry macros or exploits. Save them first if you trust the sender.
- A message can no longer position text over the reading pane, such as a fake "verified" mark, and links in image maps are removed, so every link goes through the link checks.
- An attachment you open is written readable by you only from the first moment; its folder used to be readable by others for an instant.
- "None (not secure)" now works only for a mail server on this computer, as the setting always said.
- Removing a Google account asks Google to cancel its access; before, the sign-in stayed valid at Google.
- Files chosen for attaching are forgotten after a week unless a draft still attaches them, and unsubscribe requests refuse a few more special address ranges.
- The anonymous usage count is now a choice you make. The welcome screen asks in the maintainer's own words, with neither answer picked and a "See what is sent" link that lists everything the request contains; nothing is sent until you say yes. If you already use OpenWren, your setting stays as it was.
- The usage count sends less: the major system version ("ubuntu-24") and the month of installation, instead of the full version and the week. PRIVACY.md no longer says that two requests can never be linked: on an uncommon system the facts in them may be shared by only a few installations.
- The last welcome page and a new Sponsor page in Settings say how to sponsor OpenWren on GitHub.
- The mail cleaner (ammonia) is updated to 4.2.5, which fixes a flaw in handling SVG and MathML. OpenWren does not allow those tags in mail, so it was not affected.
- If you used version 0.1.0, which stored mail unencrypted: later versions encrypted the database, but the disk space of the old unencrypted file is only overwritten over time.

## 0.1.11

- Accounts can be put in any order in Settings, Accounts: drag one by its dots, or use the arrow keys. The folder list follows.
- The welcome screen has a switch for the anonymous usage count on its "Make it yours" page, and nothing is sent before that screen is finished.
- The welcome screen scrolls in a short window, with its buttons always in view; the lower part used to be cut off.
- The sync line and the header of the folder list stay in place while the folders scroll, so the scrollbar no longer runs through the sync status popup.
- "Show what is sent" is gone from Settings, Privacy; PRIVACY.md still shows the exact request.

## 0.1.10

- The sync line at the bottom opens a list of every account with its state, so an error shows which account it belongs to.
- A button beside Settings checks for new mail now.
- Removing an account with a large mailbox no longer freezes the app; the account shows "Removing…" until it is gone.

## 0.1.9

- On Linux with Wayland, the window is sharp on a 100% monitor that sits beside a 200% screen; it used to be drawn blurred.

## 0.1.8

- A sent message's copy in Sent is saved even when the server had closed the idle connection; if it still cannot be saved, OpenWren says so.
- Send problems are written to the system log.

## 0.1.7

- Forwarding a message takes its attachments along; remove any you do not want to send.
- The forwarded message is text in the editor, so you can shorten or correct it before sending.
- After an update, OpenWren shows what is new.

## 0.1.6

- Unread messages are bold in the list and turn regular once read.

## 0.1.5

- On macOS, keyboard shortcuts use the Command key, and hints show it.
- The first version that earlier installs are told about by the update notice.

## 0.1.4

- OpenWren tells you when a new version is out, in the sidebar and in Settings, About.
- On Windows, macOS and the AppImage it installs the update for you, after checking its signature.
- Windows and macOS versions are part of every release; the macOS one runs on Apple silicon and Intel.
- A file attached to a message you are writing opens with a click on its name.

## 0.1.3

- The anonymous daily usage request is sent within 30 seconds of starting, not after several minutes.

## 0.1.2

Security fixes from a review before the public release.

- Sender checks: text chosen by the sender can no longer be read as a passed check, and a signature counts only when the sender's own domain made it. Stored results are read again.
- "Always show images from this sender" applies only when your mail server confirmed the sender.
- Unsubscribe by mail goes to one address with a short one-line subject and text; a message can no longer choose extra recipients.
- Attachments open only when they are documents, pictures, sound, video or archives; everything else is saved first.
- Releases: packages are built without access to the signing key, and the repositories are checked before they are signed again.

## 0.1.1

- The package is now called `openwren` (0.1.0 was published as `open-wren`), with a proper description and maintainer.
- OpenWren starts in the tray when you log in; switch it off in Settings → Notifications. The login entry is skipped once the program is uninstalled.
- Signatures: one table says which accounts use a signature for new mail and for replies; changes save by themselves.
- Links in a message open in the browser; the conversation list can be folded.

## 0.1.0

First version.

- Gmail (app password or Google sign-in) and any IMAP account; several accounts with "All inboxes".
- Encrypted local storage and search across the whole mailbox.
- Rich-text writing with signatures, attachments, undo send, send later and drafts kept on the server.
- Tracker removal, warnings for suspicious mail, block sender, one-click unsubscribe.
- Snooze, rules, colour categories, favourites, conversations.
- Light and dark themes, tray icon, desktop notifications.
