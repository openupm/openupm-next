---
title: "Package Storage Limits and Retirement"
author: "Favo Yang"
date: "2026-12-05"
readingTime: "2 min read"
description: "Every OpenUPM package has a 5 GB storage budget, and versions over it are announced 30 days before they retire."
cover: "/images/blog-covers/package-storage-limits.png"
editLink: false
---
# Package Storage Limits and Retirement

<BlogPostMeta />

OpenUPM has kept every published version of a package. That lets a project pinned to an old release keep installing it, at the cost of registry space: a package with years of prereleases can hold several gigabytes of files, and one package is now above 8 GB. Since the registry is free for everyone, that space comes out of the shared budget.

Each package now has a base budget of 5 GB, counted across all of its published package files. A package that needs more can add sponsored storage: $5 per month on GitHub Sponsors adds 5 GB for one designated package.

## What gets retired

When a package goes over its budget, OpenUPM retires versions until it fits again. It starts with the oldest prereleases, then moves to the oldest final releases. The 10 newest final releases are always kept, and so are the 5 newest versions of any kind.

If those retention rules keep a package above its budget, the package retirements page lists it for a separate decision instead of retiring more.

The [package storage section](/docs/adding-upm-package#package-storage-limits) of the docs has the full rules and the metadata fields.

## Adding storage with a sponsorship

One sponsorship unit is $5 per month and adds 5 GB. A sponsor can fund several packages, and a package can list several sponsors. The package metadata names each sponsor and the number of units:

```yaml
storageSponsors:
  - login: alice
    units: 2
```

OpenUPM checks the sponsorship once a month and counts only the units it confirms. When a sponsorship stops, the package returns to the base budget and gets the same 30-day notice as any other package.

Most packages will not need this. The 5 GB base covers a normal release history, and a package with years of previews can usually fit by letting the normal retirement remove the oldest ones. Sponsorship is there so the rule has a clear answer when a package genuinely needs more room.

## 30 days of notice

A storage scan runs every day. Announcements are published on the 5th of each month on the [package retirements page](/packages/retirements/). Each one lists a package, the versions that will go, and a retirement date 30 days later. A package can be withdrawn from an announcement if its quota covers it before the retirement date; versions that already retired do not come back. A new month adds its own announcement instead of moving an earlier date.

Affected versions are also marked in the package's version list. On the retirement date they disappear from the registry, so a project that pins one can no longer install it.

This is separate from the [unpublish request](https://openupm.com/docs/modifying-upm-package#unpublishing-a-version) process, which covers versions that must be removed for security, legal, or guideline reasons.

## The first announcement

The first cycle is published: 8 packages, 210 versions, and 12.49 GB to reclaim on 2027-01-04. The [retirements page](/packages/retirements/) lists every version and date.

If a package needs more than 5 GB, add a sponsorship declaration to its metadata through the usual pull request. The [storage section](/docs/adding-upm-package#package-storage-limits) shows the fields.

<BlogPostNav />
