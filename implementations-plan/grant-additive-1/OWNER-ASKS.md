# Owner asks — grant-additive-1

## Answers (decision page 221, signed 2026-12-18 19:45Z, no notes)

O1 to O4 are closed; the plan is approved.

- **O1, item 1: B.** "A, plus one line under the new rows: "Allow adds to what this app already has. To
  remove a permission, disconnect the app in Settings.""
- **O3, item 2: A.** "The authorizations row comes back among the new rows, switched On as you left it,
  so Allow shows that it now covers the new calls; you can switch it Off there."
- **O2, item 3: A.** "Code -32005 ("Limit exceeded", the code you picked on page 218, item 3 for used-up
  registrations), code word PERMISSIONS_FULL and the text "This app holds as many permissions as Nulo
  keeps. Disconnect it in Nulo and connect again."" The limit is 64 KiB per app, network and profile.
- **O4, item 4: A.** "Can also read contracts this app added with their own keys."
- **Item 5: approved**, on this proposal: "Approve to land the plan with this page's answers recorded in
  it, once Codex and Gemini have read the one section written since their last reading. A change that
  reading forces comes back to you first."

The questions as asked follow.

Your decision (decision page 218, item 4): "Add instead of replace: an approved request adds to what
the app holds. To shrink an app's permissions a person disconnects it and connects again." The plan
builds that. Four questions remain that change what a person sees or what an app receives. The
pictures are the real window at 400 px, light and dark, drawn on two sample requests.

## O1. The permissions window, when an app asks for more

Today the window says "wants more permissions", lists the new rows, and lists what the app holds under
"Already allowed". Allow then replaces each type the request names, so a held permission listed there
can disappear (in the sample, the auction and the token drop out of Details). With adding, the window's
words become true.

- **A.** No change to the window. Details keeps what the app holds and adds the new rows.
- **B.** A, plus one line under the new rows: "Allow adds to what this app already has. To remove a
  permission, disconnect the app in Settings."
- **C.** B, plus a permission the request grows shows once, among the new rows, with its new total and
  what it adds ("Every transaction, on 3 contracts", "Adds 1 contract"); "Already allowed" lists only
  what does not change.

Recommendation: **B**. It states the two rules at the moment they matter, with one line and no new row
logic. Strongest case against: one more line on every repeat request, which a person who has read it
once skims; C is tighter but hides which contract is new behind the total.

## O2. How much one app may hold, and what it is told when full

With adding, a permission only grows. An app that asks for one new contract per deal grows it on every
deal, and every app call reads every connected app's stored permissions (measured: 0.33 ms per read
empty, about 1.3 ms at 64 KiB, 13 ms at 1 MiB on the lane host).

- **A.** At most 64 KiB of stored permissions per app, network and profile (about 750 contract
  entries; an app naming each of about 100 escrows everywhere it can fits). A request that would pass it is
  refused before any window opens, with code -32005 ("Limit exceeded", the code you chose for used-up
  registrations), code word `PERMISSIONS_FULL` and the text "This app holds as many permissions as Nulo
  keeps. Disconnect it in Nulo and connect again." You see nothing: there is nothing to approve.
  Declined requests count too; a decline past the limit is still a No, only not remembered.
- **B.** The same limit, answered with code 4100, code word `PERMISSIONS_FULL` and the same text.
- **C.** The same limit, answered with today's permission refusal (4100, `SCOPE_VIOLATION`, "This
  request is outside the permissions you gave this app."). No new public answer.

Recommendation: **A**, matching your page 218 item 3. Strongest case against: in this wallet -32005 also
means "retry later" for too many pending sends, so an app that retries on -32005 retries a permanent
refusal; and the figure is a policy, measured on one host, not a proven safe value.

## O3. Signing authorizations without asking, when a request adds calls

An app you let sign its authorizations without asking asks to call something new. Today Allow quietly
extends that setting to the new calls, and the window shows the setting only inside the closed "Already
allowed" list. Keeping that is not offered: it gives the app a right no window shows.

- **A.** The authorizations row comes back among the new rows, switched On as you left it, so Allow
  shows that it now covers the new calls; you can switch it Off there.
- **B.** The row comes back switched Off: adding calls always returns the app to asking, and you turn
  silent signing on again yourself.

Recommendation: **A**. It keeps your earlier choice and shows what it will now cover at the moment it
grows. Strongest case against: a person who presses Allow without reading extends silent signing; B
makes that an explicit act, at the cost of asking again on every deal of a per-deal app.

Also in the plan, not a question: if two windows of one app are open at once and the app's calls, its
accounts or this setting changed between them, the later Allow stores the setting as asking rather
than guess what you saw. The same holds for the Settings switch against a window approved meanwhile.

## O4. The words a simulation shows when it reads contracts an app added with their own keys

An app can ask to run simulations that also read contracts it added with their own keys (an escrow's
private balance, for one). The transaction row already says "Can also use funds held in contracts this
app added with their own keys."; the simulation row says nothing, so with adding, a request that only
adds such a read would show a row that reads as one the app already holds. The plan adds a line to the
simulation row whenever it carries that read, where the transaction row's line sits; only its words are
yours. No picture: the line's place and style are the transaction row's.

- **A.** "Can also read contracts this app added with their own keys."
- **B.** "Can also read private balances in contracts this app added with their own keys."

Recommendation: **A**. It says what the permission allows, in the words of the line you already
approved for transactions. Strongest case against: "read contracts" is vaguer than B for a person who
wonders what is read; B is concrete but names balances only, while a simulation may read any private
state the contract holds.
