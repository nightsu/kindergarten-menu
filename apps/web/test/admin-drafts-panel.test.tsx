import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { MenuDraftResponse } from '@kabu-menu/shared';
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '../src/components/arc/tabs/tabs.js';
import { AdminDraftsPanel } from '../src/components/AdminDraftsPanel.js';

const SAMPLE_DRAFT: MenuDraftResponse = {
  id: '5f892dc0-37b4-429d-9ca6-2ff0232a8319',
  targetWeekStart: '2026-12-21',
  modelUsed: 'deepseek-flash',
  warnings: [
    {
      type: 'date_mismatch',
      message: '图片表头日期与目标周可能不符',
    },
  ],
  imageUrl: '/api/admin/drafts/5f892dc0-37b4-429d-9ca6-2ff0232a8319/image',
  createdAt: '2026-12-18T00:50:28.616Z',
  expiresAt: '2026-12-25T00:50:28.616Z',
  week: {
    schemaVersion: 1,
    weekStart: '2026-12-21',
    weekEnd: '2026-12-25',
    headerDateText: '2026.12.14 - 2026.12.18',
    schoolName: '阳光森林幼儿园',
    days: [
      {
        date: '2026-12-21',
        weekday: 1,
        meals: {
          breakfast: [
            { name: '皮蛋瘦肉粥', allergyAlt: null, note: null, truncated: false },
          ],
          morning_snack: [
            { name: '精品香蕉', allergyAlt: null, note: null, truncated: false },
          ],
          lunch: [
            { name: '红烧龙利鱼', allergyAlt: null, note: null, truncated: false },
          ],
          afternoon_snack: [
            { name: '混合坚果', allergyAlt: null, note: null, truncated: false },
          ],
          dinner: null,
        },
      },
    ],
  },
};

describe('AdminDraftsPanel render safety with non-empty drafts', () => {
  it('renders pending draft and AdminWeekEditor cleanly without throwing', () => {
    const html = renderToString(
      <AdminDraftsPanel
        initialMonday="2026-12-21"
        drafts={[SAMPLE_DRAFT]}
        dailyQuota={{ date: '2026-12-18', used: 2, limit: 20 }}
        publishedWeeks={[]}
        onUploadAndParse={async () => SAMPLE_DRAFT}
        onPublishDraft={async () => {}}
        onDeleteDraft={async () => {}}
      />,
    );

    expect(html).toContain('待审阅草稿');
    expect(html).toContain('草稿人工核对');
    expect(html).toContain('2026-12-21');
    expect(html).toContain('确认无误并发布');
  });

  it('marks force-mounted drafts tabpanel as hidden and inactive when another tab is active', () => {
    const html = renderToString(
      <Tabs value="settings">
        <TabsList aria-label="后台分区">
          <TabsTrigger value="drafts">草稿箱</TabsTrigger>
          <TabsTrigger value="settings">站点与分享</TabsTrigger>
        </TabsList>
        <TabsContent value="drafts" forceMount hidden>
          <div>草稿内容面板</div>
        </TabsContent>
        <TabsContent value="settings">
          <div>设置内容面板</div>
        </TabsContent>
      </Tabs>,
    );

    expect(html).toContain('data-state="inactive"');
    expect(html).toContain('hidden=""');
    expect(html).toContain('设置内容面板');
  });
});
