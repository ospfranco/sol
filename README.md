# Sol, the Weasel & Fox fork

> [!IMPORTANT]
> **Looking for Sol? You probably want [the original](https://github.com/ospfranco/sol)** by Oscar
> Franco: stable releases, automatic updates and a community. Install it with
> `brew install --cask sol`.
>
> This is a personal fork with a few changes on top. It has no releases or downloads: you
> [build it yourself](#install-this-fork). `brew install --cask sol` does **not** install this fork.

Sol is an open source launcher and command palette for macOS: apps, calculator, emoji,
translation, custom scripts and more. This fork does what the original does at version 2.1.365, without
[a few features](docs/fork/specs/06-lean.md) (among them window management, the calendar
and the clipboard manager); see
the original's [feature list](https://github.com/ospfranco/sol#features) and
[website](https://sol.ospfranco.com).

## Install this fork

You need a Mac with Apple silicon, macOS 14 or later, [Homebrew](https://brew.sh), Xcode, and an
Apple account added in Xcode (Settings → Accounts) to sign the app. The build takes about 6 GB of disk space, and the first one
several minutes.

1. **Install the tools.** Node must be 20.19.4 or later.

   ```sh
   brew install bun cocoapods node
   ```

2. **Remove the original, if you installed it with Homebrew.** Otherwise Homebrew still manages
   `Sol.app` and can overwrite the fork. Your settings stay.

   ```sh
   brew uninstall --cask sol
   ```

3. **Get the code and its dependencies.** Warnings about `gitleaks` or `gh` don't matter unless you
   want to contribute.

   ```sh
   git clone https://github.com/weaselandfox/sol.git
   cd sol
   ./scripts/worktree-setup.sh
   ```

4. **Sign with your own team.** The project is set to the fork's Apple team, which only works for
   its maintainer.

   ```sh
   open macos/sol.xcworkspace
   ```

   In Xcode, select the `sol` project, then the `macOS` target → **Signing & Capabilities** →
   **Release**, and choose your team.

5. **Build and install.**

   ```sh
   ./scripts/install-local.sh
   ```

   This builds the app, moves any existing `/Applications/Sol.app` to the Trash, and installs and
   opens the fork. macOS then asks for Accessibility and other permissions, also if you had
   already given them to the original.

The fork uses the same app name, bundle ID and settings folder (`~/.config/sol/`) as the original.
Your settings carry over, but you can't use the two side by side.

### Update

In the `sol` folder:

```sh
git pull --rebase --autostash
./scripts/worktree-setup.sh
./scripts/install-local.sh
```

### Go back to the original

Quit Sol, move `/Applications/Sol.app` to the Trash, then:

```sh
brew install --cask sol
```

## Problems

If something goes wrong in this fork, check whether the original does it too before you
[report it there](https://github.com/ospfranco/sol/issues). Please don't report problems that only
this fork has to the original project; a [pull request](https://github.com/weaselandfox/sol/pulls)
here is welcome.

## Development

- [`CLAUDE.md`](CLAUDE.md): building, running and testing, and the rules for changes.
- [`FORK.md`](FORK.md): how the fork relates to the original, and syncing with it.
- [`docs/fork/analysis.md`](docs/fork/analysis.md): the architecture.

Skip the original's `mise install`, `bun pods`, `bun dev` and `bun release`: they delete the
`Podfile.lock`, don't work, or belong to the original's release process.

A change that would help every Sol user is better sent to
[the original](https://github.com/ospfranco/sol).

## Credits and license

Sol is made by [Oscar Franco](https://github.com/ospfranco) and its
[contributors](https://github.com/ospfranco/sol/graphs/contributors). This fork is kept by
[Weasel & Fox](https://github.com/weaselandfox) and isn't affiliated with the original project.

[MIT License](LICENSE), like the original.
