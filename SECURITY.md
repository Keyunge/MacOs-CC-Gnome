# Security Policy

## Supported versions

Only the latest release of this extension is supported with security fixes.
Install the latest version from [GitHub Releases](https://github.com/keyunge/macos-cc/releases)
or from the [GNOME Shell Extensions site](https://extensions.gnome.org) to stay supported.

| Version | Supported |
| ------- | --------- |
| Latest release | ✅ |
| Older releases | ❌ |

## Reporting a vulnerability

Please report security vulnerabilities privately. Do not open a public issue.

1. Go to the repository: <https://github.com/keyunge/macos-cc>
2. Open the **Security and quality** tab.
3. In the left sidebar, under "Reporting", click **Report a vulnerability**
   (GitHub private vulnerability reporting).
4. Fill in the form:
   - Affected version of the extension.
   - Your GNOME Shell version.
   - A clear description of the problem.
   - Steps to reproduce the problem.
   - The impact you expect (for example: code execution, data leak, crash of GNOME Shell).

If private reporting is not available in the repository, create a
[GitHub Security Advisory](https://github.com/keyunge/macos-cc/security/advisories)
draft, or contact the maintainer through the repository profile.

## What happens next

- The maintainer confirms receipt of the report.
- The maintainer checks and fixes the problem.
- The fix is published in a new release.
- The vulnerability is disclosed after the fix is available.

## Scope

This extension runs inside GNOME Shell with your user session privileges.
Report any problem that lets another application or person:

- run code in your GNOME Shell session without your action,
- read your notifications, clipboard, or desktop files without your action,
- write or delete files in your home folder without your action.

Normal bugs (visual glitches, layout problems, crashes without security impact)
still go to the regular issue tracker.
