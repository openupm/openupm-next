import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { KIE_AFFILIATE_URLS } from "../../docs/.vuepress/kieAffiliate";

const readVuepressFile = (path: string): string =>
  readFileSync(
    fileURLToPath(new URL(`../../docs/.vuepress/${path}`, import.meta.url)),
    "utf8",
  );

describe("KIE affiliate placement", () => {
  it("only keeps the AI detail placement", () => {
    expect(KIE_AFFILIATE_URLS).toEqual({
      ai: "https://link.littlebigfun.com/kie-ai",
    });
  });

  it("does not show the card on list pages", () => {
    const source = readVuepressFile("layouts/PackageListLayout.vue");

    expect(source).not.toContain("KieAffiliateAd");
    expect(source).not.toContain("KIE_AFFILIATE_URLS");
    expect(source).not.toContain('type: "kie"');
  });

  it("shows the detail card only when the package has the ai topic", () => {
    const source = readVuepressFile("layouts/PackageDetailLayout.vue");
    const detailCard = source.indexOf(
      '<KieAffiliateAd v-if="showKieAd" variant="sidebar" :href="KIE_AFFILIATE_URLS.ai" />',
    );
    const subpageSection = source.indexOf('<section class="subpage-section">');

    expect(source).toContain(
      'const isAiTopic = computed(() => topics.value.some((topic) => topic.slug === "ai"));',
    );
    expect(source).toContain(
      "const showKieAd = computed(() => isAiTopic.value);",
    );
    expect(detailCard).toBeGreaterThan(-1);
    expect(detailCard).toBeLessThan(subpageSection);
  });

  it("labels the card as an affiliate placement, leads with the discount and blocks SEO weight", () => {
    const source = readVuepressFile("components/KieAffiliateAd.vue");

    expect(source).toContain("Affiliate");
    expect(source).not.toContain("Sponsor");
    expect(source).not.toContain("Ad · Affiliate");
    expect(source).toContain("Up to 88% off official AI API prices");
    expect(source).toContain("80 free credits");
    expect(source).toContain('src="/images/ads/kie-logo.png"');
    expect(
      existsSync(
        fileURLToPath(
          new URL(
            "../../docs/.vuepress/public/images/ads/kie-logo.png",
            import.meta.url,
          ),
        ),
      ),
    ).toBe(true);
    expect(source).toContain('rel="sponsored nofollow noopener"');
    expect(source).toContain('target="_blank"');
    expect(source).not.toContain("?ref=");
  });
});
