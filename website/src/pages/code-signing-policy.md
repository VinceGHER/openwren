---
layout: ../layouts/Base.astro
title: Code signing policy
description: How OpenWren's Windows releases are signed, who may approve a signature, and where to read what the app sends over the network.
---

# Code signing policy

Free code signing provided by [SignPath.io](https://about.signpath.io), certificate by [SignPath Foundation](https://signpath.org).

**Status:** the certificate has not been issued yet. Until it is, the Windows installer is published unsigned and Windows may show a warning. Once releases are signed, Windows shows "SignPath Foundation" as the publisher.

## What is signed

The Windows app (`openwren.exe`) and its installer. Both are built from the public [source code](https://github.com/VinceGHER/openwren) by [GitHub Actions](https://github.com/VinceGHER/openwren/actions/workflows/release.yml), never on a personal computer. The certificate is used only for OpenWren's own files.

Linux packages are signed with a different key; see the [security page](/security/).

## Who does what

| Role | What they do | Members |
|---|---|---|
| Authors | May change the source code | [VinceGHER](https://github.com/VinceGHER) |
| Reviewers | Review every change proposed by anyone who is not an author | [VinceGHER](https://github.com/VinceGHER) |
| Approvers | Approve each signing request by hand, for every release | [VinceGHER](https://github.com/VinceGHER) |

## Privacy

The [privacy page](/privacy/) lists every network request OpenWren makes, when it makes it, and how to switch it off.

## Report a problem

If a signed OpenWren file looks wrong or behaves badly, [report it privately](https://github.com/VinceGHER/openwren/security/advisories/new). You can also write to SignPath at [support@signpath.io](mailto:support@signpath.io).
