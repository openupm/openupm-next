---
title: "The UnityNuGet Package Catalog Moves to OpenUPM"
author: "Favo Yang"
date: "2026-11-30"
readingTime: "1 min read"
description: "The curated UnityNuGet package list now lives in openupm/unitynuget-registry. Package availability is unchanged, and new package requests go to the new repository."
cover: "/images/blog-covers/unitynuget-catalog-moves-to-openupm.png"
editLink: false
---
# The UnityNuGet Package Catalog Moves to OpenUPM

<BlogPostMeta />

The curated package list behind UnityNuGet now lives in its own OpenUPM repository, [openupm/unitynuget-registry](https://github.com/openupm/unitynuget-registry).

The catalog is the public list of NuGet packages that UnityNuGet converts into UPM packages under the `org.nuget` scope. Keeping it separate lets the software and the package list change on their own schedules. [Borja Domínguez](https://github.com/bdovaz) maintains the UnityNuGet software, while OpenUPM provides the hosted service.

Nothing changes for projects that already use `org.nuget` packages. Existing packages remain available through OpenUPM and [the hosted UnityNuGet registry](https://unitynuget-registry.openupm.com).

To add a NuGet package, open a pull request against the new repository. Each pull request runs `unityNuGet validate` on the changed entries, and pure additions that pass the checks can be merged automatically. The [README](https://github.com/openupm/unitynuget-registry#readme) covers the package rules and the full contribution steps.

The [NuGet Packages](https://openupm.com/nuget/) documentation page has the current setup instructions for using the registry through OpenUPM.

<BlogPostNav />
