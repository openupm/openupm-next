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

Each package now has a storage budget of 5 GB, counted across all of its published package files. A package that needs more can set `storageQuotaGb` in its metadata, and that value replaces the default.

## What gets retired

When a package goes over its budget, OpenUPM retires versions until it fits again. It starts with the oldest prereleases, then moves to the oldest final releases. The 10 newest final releases are always kept, and so are the 5 newest versions of any kind.

If those retention rules keep a package above its budget, the package retirements page lists it for a separate decision instead of retiring more.

The [package storage section](https://openupm.com/docs/adding-upm-package#package-storage-limits) of the docs has the full rules and the metadata field.

## 30 days of notice

A storage scan runs every day. Announcements are published on the 5th of each month on the [package retirements page](https://openupm.com/packages/retirements/). Each one lists a package, the versions that will go, and a retirement date 30 days later. An announced list never changes, and a new month adds its own announcement instead of moving an earlier date.

Affected versions are also marked in the package's version list. On the retirement date they disappear from the registry, so a project that pins one can no longer install it.

This is separate from the [unpublish request](https://openupm.com/docs/modifying-upm-package#unpublishing-a-version) process, which covers versions that must be removed for security, legal, or guideline reasons.

## The first announcement

The first cycle is published: 8 packages, 210 versions, and 12.49 GB to reclaim on 2027-01-04. The [retirements page](https://openupm.com/packages/retirements/) lists every version and date.

If a package needs more than 5 GB for a good reason, add `storageQuotaGb` to its metadata YAML through the usual pull request.

<BlogPostNav />
