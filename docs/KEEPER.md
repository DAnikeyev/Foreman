# The keeper: a credential by name, and nowhere else

A company that acts on the internet needs credentials: a token to publish with, a key to a registry, an account to read
from. The kernel keeps none today, and needs none: a worker that logs in by itself brings what its own session has, and
the `env` of a transport says "Never a secret: the file is committed" (§6.5.6). This page designs the keeper: a value
goes from a store of the machine to the environment of a worker, by name, and is written nowhere. The stores are options
for the operator to choose from. Nothing of it is built. Section numbers are those of `ARCHITECTURE.md`; what is said of
Windows, of macOS, of Linux and of Node was read on 2026-12-13 from the pages named at the end.

## The rule

- **A role says which names it may use:** `"secrets": ["publish-token"]` in `roles.json`; left out, none. The placeholder
  `{secret:name}` is written in two places alone: in the `env` of a transport, `"MY_TOKEN": "{secret:publish-token}"`
  (§6.5.6), and in the `env` of the wake command, a field `commands.wakeEnv` beside `commands.wake` (§6.5.3), an object
  of strings.
- **Never in an argument.** The placeholders of a command line are those they are (§6.5.6, §6.12), for a command line is
  visible to every process. `{secret:…}` is refused wherever the kernel reads a text it is given — a command string, a
  command line, a task, a charter, a rule —: in a command string and a command line, where a `{word}` that is no
  placeholder is refused today, by a check widened to see a word with a colon in it; in a task and a rule, as a `<word>`
  in a line is (§6.5.4); in a charter, when its role is read, which reads none of its content today. An event carries
  none: the kernel writes the events, and writes none of it. The message names the two places where the placeholder may
  be written.
- **Asked at the start, and kept nowhere.** The kernel asks the keeper for a value at two moments alone: when a headless
  transport starts a child, and when it starts the wake command (§6.12). It hands the value to the environment of that
  program and keeps no copy: not in the prompt, which is stored (§6.6); not in the ledger, an event or a log; not on the
  page. §1 says of the kernel "It holds no secret"; the first part changes it to *keeps none*: a value passes through. A
  session that comes by itself brings what its own environment has: `bridge` starts nothing.
- **A child gets what its role may use, and no more.** The `env` of a transport is what its children may get, and a
  transport serves many roles (§6.12): a variable whose name the role of the job may not use is left out for that child.
  The wake command is started for a job too, and its `env` is read by the role of that job in the same way.
- **What the kernel keeps of a worker is read through what it handed it.** The last 20 lines of a child (§6.12), the
  message of a failure, the data of an event: each value handed to that worker is replaced by `{secret:name}` before it
  is kept. What a worker writes into its own files is the worker's: nothing else on the machine is watched.
- **What a worker starts inherits it**, as Node says of the environment of a child: "Default: process.env". A secret is
  for the program of the role, and whoever writes that program decides what in it may see the variable.

## The keeper

**One function.** `read(name)`, given to the transports as their spawner is (§7.7), and a fake in the tests: a test
touches no credential store. The kernel adds no package: a store is reached as a worker is, through a program started
with no shell (§6.12), or by none at all.

**The commands.** `foreman secret list`: every name, which roles may use it, who hands it, and whether the store holds
it. `foreman secret set {name}` asks for the value, or reads it from the standard input — never from an argument, which
is a command line. `foreman secret remove {name}`. The two last come with the stores (part 3), and each is written to in
its own way — but the environment of the server by none: with that store they name the variable to set and where, and
write nothing, for no process changes the environment of another.

**What `doctor` says.** Two findings:

| Code | Severity | When |
|---|---|---|
| `secret.missing` | a problem | A name that a role may use, or that a transport or the wake command hands, and the store does not hold: `The secret "{name}" is in no store: put it in with {cli} secret set {name}`. Checked before `secret.unused`. At the start of a child such a name starts nothing: the job is handed back as a fault of the worker's is (J14, `docs/FALLBACK.md`), and until that is built the attempt fails as one of a child that could not be started does (§6.12). Before a store is chosen the same code says it: `secrets.store names no store on this machine` |
| `secret.unused` | a warning | The names the other finding left: one that something hands and no role may use, one that a role may use and nothing hands, and one that only the store holds. The message names the role or the transport |

The token of a hook (`docs/TRIGGERS.md`) stays in the ledger: its row changes to keep a name when the store of its system
is built.

## The stores: options, and what each costs

The store is named in one setting of the ledger, `secrets.store`, changed by `settings set`: its home is the machine, for
a company folder is cloned from one system to another.

| System | The store | Reached by | What it costs |
|---|---|---|---|
| Windows | A file encrypted for the user, by DPAPI | Windows PowerShell, which "ships in Windows": `ConvertFrom-SecureString` to put a value in — "If no key is specified, the Windows Data Protection API (DPAPI) is used" — and `ConvertTo-SecureString` to read it | "decryption usually can only be done on the computer where the data was encrypted": put in again on each machine. And Microsoft is "no longer updating Windows PowerShell with new features" |
| macOS | The Keychain, an item a name | `security add-generic-password -s foreman -a {name}`, read back by `find-generic-password -w` | Nothing to install. "By default, the application which creates an item is trusted to access its data without warning": the application is `security` |
| Linux | A file only the machine reads | `systemd-creds`, "Added in version 250": `encrypt` by the operator, `decrypt` by the keeper | With a TPM2 chip the file "can only be decrypted again by the local machine"; the other key is "only accessible to the root user". Nothing where there is no systemd, and no TPM2 key in a container |
| Linux, a desktop | The Secret Service — GNOME Keyring, KWallet | `secret-tool store` and `secret-tool lookup`, of the libsecret package | "a service running in the user's login session": none where nobody is logged in. "If necessary an item will be unlocked", and the service "may need to prompt the user" |
| Any | The environment of the server | No program: `FOREMAN_SECRET_{NAME}`, set by the shell of the operator or by a manager of secrets before `foreman start` | Nothing to install. What starts the server must have them; the kernel takes them out of the environment of a child before it adds the granted ones |
| Any | A file encrypted by `age`, the key outside the company | `age --decrypt --identity {key}` | `age` is "a simple, modern and secure file encryption tool" to install: the company's dependency and not the package's. Its key must be kept somewhere — the same question, one level up |

**What none of them does.** Each keeps a secret from a copy of the company folder, which a committed file does not. None
keeps it from another program of the same user: DPAPI decrypts for "a user with logon credentials that match those of the
user who encrypted the data", and an item made through `security` is `security`'s.

**A guide to the choice**, and no more than a guide. One person at one machine, a server with no session: the environment
of the server, the same on the three systems and the least to build. A laptop that travels with its owner: the Keychain
on macOS, DPAPI on Windows. Linux with neither a desktop nor a TPM2: the environment of the server, or `age`.

## The parts, in their order

1. **By name:** `secrets` in `roles.json`, `{secret:name}` in the two `env`s, the refusals, a child given what its role
   may use, what the kernel keeps of a worker read through it, `read(name)` with a fake in the tests. 2. **What `doctor`
   says:** `foreman secret list` and the two findings. 3. **The stores:** one change for each system chosen,
   `secrets.store`, `foreman secret set` and `foreman secret remove`. Each part is built by a change of its own, in this
   order. The third waits for the operator's word on the store of each system; the first two need none. Until it lands no
   store is chosen: every name is `secret.missing`, and `foreman secret set` and `foreman secret remove` do not exist.

## Where the outside facts come from

- Microsoft Learn, *What is Windows PowerShell?*:
  <https://learn.microsoft.com/en-us/powershell/scripting/windows-powershell/install/installing-windows-powershell>.
- Microsoft Learn, *ConvertFrom-SecureString* and *ConvertTo-SecureString*:
  <https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.security/convertfrom-securestring>,
  <https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.security/convertto-securestring>.
- Microsoft Learn, *CryptProtectData function (dpapi.h)*:
  <https://learn.microsoft.com/en-us/windows/win32/api/dpapi/nf-dpapi-cryptprotectdata>.
- `security(1)`, the man pages of Xcode as mirrored: <https://keith.github.io/xcode-man-pages/security.1.html>.
- freedesktop.org, *systemd-creds*: <https://www.freedesktop.org/software/systemd/man/latest/systemd-creds.html>.
- GNOME, *libsecret*: `secret-tool(1)`, <https://man.archlinux.org/man/secret-tool.1.en>; and the *Secret Service API
  Draft*, <https://specifications.freedesktop.org/secret-service/latest/>.
- age: <https://age-encryption.org/>. Node.js, *Child process: `spawn`*:
  <https://nodejs.org/api/child_process.html#child_processspawncommand-args-options>.
