import { defineConfig } from 'vitepress'

export default defineConfig({
  title: 'A64Core',
  description:
    'Modular UEFI bootloader, EL2 monitor, and kernel extensions for booting ARM64e Darwin / XNU on generic AArch64 platforms.',
  cleanUrls: true,
  head: [
    ['link', { rel: 'icon', type: 'image/svg+xml', href: '/logo.svg' }],
    ['meta', { name: 'theme-color', content: '#2563eb' }]
  ],
  themeConfig: {
    logo: '/logo.svg',
    siteTitle: 'A64Core',
    nav: [
      { text: 'Guide', link: '/guide/overview' },
      { text: 'Status', link: '/status' },
      { text: 'Repositories', link: '/repositories' }
    ],
    sidebar: {
      '/guide/': [
        {
          text: 'Guide',
          items: [
            { text: 'Overview & Architecture', link: '/guide/overview' },
            { text: 'Building', link: '/guide/building' },
            { text: 'EL2 Monitor & Virtualization', link: '/guide/el2-monitor' },
            { text: 'Configuration Reference', link: '/guide/configuration' },
            { text: 'Debugging Guide', link: '/guide/debugging' },
            { text: 'Kernel Extensions & ADT Bindings', link: '/guide/kexts' }
          ]
        },
        {
          text: 'Project',
          items: [
            { text: 'Hardware Status', link: '/status' },
            { text: 'Repositories', link: '/repositories' }
          ]
        }
      ]
    },
    socialLinks: [{ icon: 'github', link: 'https://github.com/A64Core' }],
    search: {
      provider: 'local'
    },
    footer: {
      copyright: 'Copyright © 2026 A64Core Contributors'
    }
  }
})
