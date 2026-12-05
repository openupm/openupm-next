<!-- eslint-disable vue/multi-word-component-names -->
<script setup lang="ts">
import { computed } from 'vue';
import {
  OpenUPMGitHubRepoUrl,
  getAPIBaseUrl,
} from '@openupm/common/build/urls.js';
import { useI18n } from 'vue-i18n';

const { t } = useI18n();

const aboutLinks = computed(() => [
  { link: "/docs/team", text: t("team") },
  {
    link: "/docs/code-of-conduct",
    text: t("code-of-conduct")
  },
  { link: "/docs/terms", text: t("terms-of-use") },
  {
    link: "/docs/privacy",
    text: t("privacy-policy")
  },
  {
    link: "https://status.openupm.com/",
    text: t("website-status")
  },
  {
    link: "/queue/",
    text: t("queue-status")
  },
  {
    link: "/packages/retirements/",
    text: t("package-retirements")
  },
  {
    link: "/trends/",
    text: t("trends")
  }
]);

const connectLinks = computed(() => {
  return [
    {
      link: OpenUPMGitHubRepoUrl,
      text: t("github"),
      icon: "fab fa-github",
      iconLeft: true
    },
    {
      link: "https://twitter.com/openupmupdate",
      text: t("twitter"),
      icon: "fab fa-twitter",
      iconLeft: true
    },
    {
      text: t("discord"),
      link: "https://discord.gg/FnUgWEP",
      icon: "fab fa-discord",
      iconLeft: true
    },
    {
      link: "mailto:hello@openupm.com",
      text: t("contact-us"),
      icon: "fas fa-envelope",
      iconLeft: true
    },
    {
      link: `${getAPIBaseUrl()}/feeds/updates/rss`,
      text: t("package-updates"),
      icon: "fa fa-rss-square",
      raw: true,
      iconLeft: true
    },
    {
      link: "https://openupm.com/blog/rss.xml",
      text: t("blog-rss"),
      icon: "fa fa-rss-square",
      raw: true,
      iconLeft: true
    }];
});

const description = computed(() => t("site-desc"));

</script>

<template>
  <div class="page-footer">
    <div class="page-footer-box">
      <div class="columns">
        <div class="column col-3 col-md-6 col-sm-12">
          <h5>OpenUPM</h5>
          <p class="disclaimer">
            <span class="disclaimer-title text-bold">Disclaimer <br /></span>
            OpenUPM is an autonomous, open-source service and is not associated with Unity Technologies Inc.
          </p>
          <p>{{ description }}</p>
          <ul>
            <li>{{ $t("footer-copyright") }}</li>
          </ul>
        </div>
        <div class="column col-4 col-md-6 col-sm-12">
          <div class="columns">
            <div class="column col-4 col-md-4 col-sm-6">
              <h5>{{ $t("about") }}</h5>
              <ul>
                <li v-for="(link, index) in aboutLinks" :key="index">
                  <AutoLink class :item="link" />
                </li>
              </ul>
            </div>
            <div class="column col-4 col-md-4 col-sm-6">
              <h5>{{ $t("connect") }}</h5>
              <ul>
                <li v-for="(link, index) in connectLinks" :key="index">
                  <AutoLink :item="link" />
                </li>
              </ul>
            </div>
          </div>
        </div>
        <div class="column col-5 col-md-12 col-sm-12">
          <!-- <h5>&nbsp;</h5>
          <div>
            <ul>
              <li class="mb-2">
                <a href="https://m.do.co/c/50e7f9860fa9" rel="noopener noreferrer"
                  aria-label="Powerred by DigitalOcean">
                  <img
                    src="https://opensource.nyc3.cdn.digitaloceanspaces.com/attribution/assets/PoweredByDO/DO_Powered_by_Badge_white.svg"
                    alt="Powerred by DigitalOcean" width="180" />
                </a>
              </li>
              <li class="mb-2">
                <a href="https://www.netlify.com" rel="noopener noreferrer" aria-label="Deploys by Netlify">
                  <img src="https://www.netlify.com/img/global/badges/netlify-dark.svg" alt="Deploys by Netlify" />
                </a>
              </li>
            </ul>
          </div> -->
        </div>
      </div>
    </div>
  </div>
</template>

<style lang="scss" scoped>
@use '@/styles/palette' as *;

.page-footer {
  --c-text-footer: #ccc;
  background-color: $primary-color;
  color: var(--c-text-footer);

  a {
    color: var(--c-text-footer);
  }

  .disclaimer {
    border-left: 0.2rem solid var(--c-tip);
    padding-left: 0.5rem;
  }

  .page-footer-box {
    padding: 1.5rem 0 1.5rem 2rem;

    h5 {
      font-weight: 600;
      margin-bottom: 1rem;
    }

    h5,
    p,
    ul,
    li {
      font-size: 0.7rem;
    }

    ul {
      list-style: none;
      margin: 0 0 0.7rem;

      li {
        margin-top: 0;
      }

    }
  }
}

:global(:is(.dark, [data-theme='dark']) .page-footer) {
  background-color: var(--c-bg-light);
}
</style>
