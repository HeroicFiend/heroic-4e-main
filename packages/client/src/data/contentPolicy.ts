/**
 * Heroic4e Content Policy
 *
 * Displayed during registration, accessible from footer/settings,
 * and referenced in content reports.
 */

export const CONTENT_POLICY_VERSION = '1.0';
export const CONTENT_POLICY_DATE = '2026-04-01';

export const CONTENT_POLICY = {
  title: 'Heroic4e Community Content Policy',
  version: CONTENT_POLICY_VERSION,
  effectiveDate: CONTENT_POLICY_DATE,

  summary: `Heroic4e is a platform for the D&D 4th Edition community. We encourage creativity, dark fantasy themes, and homebrew content — but we have clear lines to keep the community safe and welcoming for everyone.`,

  sections: [
    {
      title: 'What\'s Welcome',
      items: [
        'Homebrew content for D&D 4e: powers, feats, items, monsters, classes, and more',
        'Battle maps, encounter designs, and campaign materials',
        'Dark, mature, or horror-themed fantasy content (undead, demons, violence, moral ambiguity)',
        'Constructive criticism and feedback on community content',
        'Fan art, character portraits, and token images you have rights to use',
      ],
    },
    {
      title: 'What\'s Not Allowed',
      items: [
        'Hate speech, slurs, or content targeting real-world races, ethnicities, religions, genders, or sexual orientations',
        'Sexually explicit content, pornographic imagery, or sexual content involving minors in any form',
        'Real-world violence, threats, or content promoting harm to real people',
        'Harassment, bullying, or targeted attacks against other users',
        'Spam, scams, phishing links, or commercial advertising',
        'Content that impersonates other users or public figures',
        'Malicious content designed to crash, exploit, or abuse the platform',
      ],
    },
    {
      title: 'Asset Usage Policy',
      description: 'Heroic4e includes map-building assets created by DnDungeon (https://dndungeon.com). These assets are provided under a special license agreement and remain the intellectual property of DnDungeon / Cyclopean. For full details on DnDungeon\'s asset licensing terms, visit their license page: https://dndungeon.com/pages/dndungeon-assets-license',
      items: [
        'All built-in map terrain textures, wall segments, object sprites, path elements, and lighting effects are the property of DnDungeon and are licensed exclusively for use within the Heroic4e platform',
        'You may NOT extract, download, scrape, or redistribute individual map assets for use outside of Heroic4e',
        'You may NOT use exported map images to isolate or repackage DnDungeon assets for sale or free distribution',
        'Exported map images include a "Map assets by DnDungeon" attribution watermark — removing this watermark is a violation of this policy',
        'Maps you create using these assets may be shared within Heroic4e (community page, campaigns) but the underlying assets remain DnDungeon\'s property',
        'If you wish to use DnDungeon assets outside of Heroic4e, please purchase a license directly from https://dndungeon.com',
        'You retain full ownership of your original homebrew content: text, stat blocks, descriptions, and any custom artwork you upload',
        'By setting content to Public, you grant Heroic4e a non-exclusive license to display it on the platform — you can revoke this at any time by setting it back to Private',
        'You may not upload content you don\'t have rights to (copyrighted material, stolen artwork, AI-generated content claimed as original)',
      ],
    },
    {
      title: 'Enforcement',
      items: [
        'Reported content is reviewed by the Heroic4e team',
        'First violations: content removed with a warning',
        'Repeated violations: temporary account suspension',
        'Severe violations (hate speech, explicit content, threats): immediate permanent ban',
        'All enforcement decisions can be appealed by contacting support',
      ],
    },
    {
      title: 'The Gray Area',
      description: 'D&D is a game about heroes and villains. Some content lives in a gray area:',
      items: [
        'Evil-aligned characters and campaigns are fine — this is D&D',
        'In-game slavery, oppression, or dark societies as plot elements are acceptable if handled thoughtfully',
        'Gore and violence in monster descriptions, trap effects, and combat narratives are expected',
        'Mature themes (addiction, trauma, moral corruption) are fine when used for storytelling, not shock value',
        'If you\'re unsure whether your content crosses a line, err on the side of adding a content warning tag',
      ],
    },
  ],

  reportCategories: [
    { id: 'hate_speech', label: 'Hate Speech / Discrimination', description: 'Content targeting real-world groups' },
    { id: 'sexual_content', label: 'Sexual / Explicit Content', description: 'Pornographic or sexually explicit material' },
    { id: 'harassment', label: 'Harassment / Bullying', description: 'Targeted attacks against a user' },
    { id: 'stolen_content', label: 'Stolen Content / Copyright', description: 'Content the uploader doesn\'t own' },
    { id: 'asset_theft', label: 'Asset Redistribution', description: 'Extracting or redistributing platform assets' },
    { id: 'spam', label: 'Spam / Scam', description: 'Commercial spam, phishing, or scam content' },
    { id: 'impersonation', label: 'Impersonation', description: 'Pretending to be another user or figure' },
    { id: 'other', label: 'Other', description: 'Something else that violates the content policy' },
  ],
} as const;

export type ReportCategory = typeof CONTENT_POLICY.reportCategories[number]['id'];

/** One run of policy text; `href` when the run is a link to DnDungeon's own site. */
export interface PolicyTextPart { text: string; href?: string }

/**
 * A section description as text runs, with DnDungeon's addresses as links — rendered as Vue nodes, never as
 * markup, so the policy text stays text.
 */
export function policyTextParts(text: string): PolicyTextPart[] {
  const out: PolicyTextPart[] = [];
  const re = /https:\/\/dndungeon\.com[^\s,)]*/g;
  let last = 0;
  for (const m of text.matchAll(re)) {
    const url = m[0].replace(/[.]+$/, '');
    const at = m.index ?? 0;
    if (at > last) out.push({ text: text.slice(last, at) });
    out.push({ text: url, href: url });
    last = at + url.length;
  }
  if (last < text.length) out.push({ text: text.slice(last) });
  return out;
}
