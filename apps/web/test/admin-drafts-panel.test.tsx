import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type {
  AdminWeekResponse,
  MenuDraftResponse,
  PublicSettings,
  PushChannelStatus,
  PushSettings,
} from '@kabu-menu/shared';
import { AdminMenusTab } from '../src/components/AdminMenusTab.js';
import { AdminPreferencesTab } from '../src/components/AdminPreferencesTab.js';
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '../src/components/arc/tabs/tabs.js';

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
            { name: '桂花米糕', allergyAlt: null, note: null, truncated: false },
          ],
          dinner: null,
        },
      },
    ],
  },
};

const SAMPLE_PUBLISHED_WEEKS: AdminWeekResponse[] = [
  {
    week: {
      schemaVersion: 1,
      weekStart: '2026-12-14',
      weekEnd: '2026-12-18',
      headerDateText: '2026. 12. 14-2026. 12. 18',
      schoolName: '阳光森林示例幼儿园',
      days: [
        {
          date: '2026-12-18',
          weekday: 5,
          meals: {
            breakfast: [
              { name: '鲜蔬肉丝通心粉', allergyAlt: null, note: null, truncated: false },
            ],
            morning_snack: null,
            lunch: [
              { name: '红烧狮子头', allergyAlt: null, note: null, truncated: false },
            ],
            afternoon_snack: null,
            dinner: null,
          },
        },
      ],
    },
    imageUrl: '/api/public/images/demo.jpg',
    revision: 1,
    hasPreviousRevision: false,
    previousRevision: null,
    updatedAt: '2026-12-14T08:00:00.000Z',
  },
  {
    week: {
      schemaVersion: 1,
      weekStart: '2026-12-21',
      weekEnd: '2026-12-25',
      headerDateText: null,
      schoolName: null,
      days: [
        {
          date: '2026-12-21',
          weekday: 1,
          meals: {
            breakfast: [
              { name: '小米南瓜粥', allergyAlt: null, note: null, truncated: false },
            ],
            morning_snack: null,
            lunch: null,
            afternoon_snack: null,
            dinner: null,
          },
        },
      ],
    },
    imageUrl: null,
    revision: 1,
    hasPreviousRevision: false,
    previousRevision: null,
    updatedAt: '2026-12-18T02:00:00.000Z',
  },
];

const SAMPLE_SETTINGS: PublicSettings = {
  siteTitle: '宝宝每日食谱',
  hideSchoolName: true,
  cutoffHour: 16,
  likedKeywords: ['煎鸡蛋'],
  allergyKeywords: ['芒果'],
  dislikeKeywords: ['菠萝'],
};

const SAMPLE_PUSH_SETTINGS: PushSettings = {
  dailyPushEnabled: true,
  dailyPushTime: '20:00',
  morningPushEnabled: true,
  morningPushTime: '15:00',
  barkEnabled: true,
  wxpusherEnabled: true,
  sundayReminderEnabled: true,
  sundayReminderTime: '19:00',
  includeFamilyPassInLinks: true,
};

const SAMPLE_CHANNEL_STATUS: PushChannelStatus = {
  bark: {
    configured: true,
    deviceCount: 1,
    maskedKeys: ['******'],
    serverUrl: 'https://api.day.app',
    adminReminderReady: true,
    maskedAdminKeys: ['******'],
  },
  wxpusher: {
    configured: false,
    maskedAppToken: null,
    topicIds: [],
  },
  publicBaseUrl: 'https://kabu-menu.ethan-snacks.top',
};

describe('2-Tab Admin Console (AdminMenusTab & AdminPreferencesTab)', () => {
  it('renders zero-date-picker upload, pending draft preview + confirm publish, and [本周] default published week with delete', () => {
    const html = renderToString(
      <AdminMenusTab
        serverTime={Date.parse('2026-12-18T11:30:00+08:00')}
        drafts={[SAMPLE_DRAFT]}
        dailyQuota={{ date: '2026-12-18', used: 2, limit: 20 }}
        publishedWeeks={SAMPLE_PUBLISHED_WEEKS}
        onUploadAndParse={async () => SAMPLE_DRAFT}
        onPublishDraft={async () => {}}
        onDeleteDraft={async () => {}}
        onGenerateAdvice={async (week) => ({ week, modelUsed: 'deepseek-flash' })}
        onSavePublishedWeek={async () => {}}
        onDeletePublishedWeek={async () => {}}
      />,
    );

    expect(html).toContain('上传食谱图一键识别');
    expect(html).toContain('无需手动选日期');
    expect(html).toContain('待确认发布：');
    expect(html).toContain('12/21 – 12/25');
    expect(html).toContain('归属周不对？点此改期');
    expect(html).toContain('确认无误并发布');
    expect(html).toContain('本周');
    expect(html).toContain('下周');
    expect(html).toContain('鲜蔬肉丝通心粉');
    expect(html).toContain('重算回家建议');
    expect(html).toContain('删除该周');
  });

  it('renders AdminPreferencesTab with three-track dietary inputs and dual-window push toggles', () => {
    const html = renderToString(
      <AdminPreferencesTab
        settings={SAMPLE_SETTINGS}
        pushSettings={SAMPLE_PUSH_SETTINGS}
        channelStatus={SAMPLE_CHANNEL_STATUS}
        recentLogs={[
          {
            id: 1,
            targetDate: '2026-12-18',
            channel: 'bark',
            triggerType: 'morning_today',
            status: 'sent',
            detail: 'sent 1 device',
            sentAt: '2026-12-18T01:00:00.000Z',
          },
        ]}
        familyPassEnabled
        familyShareUrl="https://kabu-menu.ethan-snacks.top/?k=demo"
        testing={false}
        lastTestResult={null}
        onSaveSettings={async () => {}}
        onSavePushSettings={async () => {}}
        onSendTestPush={async () => {}}
      />,
    );

    expect(html).toContain('❤️ 爱吃 / 偏爱做法');
    expect(html).toContain('😣 不爱吃 / 挑食做法');
    expect(html).toContain('🚨 过敏食材（安全红线）');
    expect(html).toContain('保存设置');
    expect(html).toContain('前一晚明日食谱预告');
    expect(html).toContain('当日在园食谱与放学备餐建议');
    expect(html).toContain('当日食谱与备餐建议');
    expect(html).toContain('当日推送时间');
  });

  it('marks force-mounted menus tabpanel as hidden and inactive when preferences tab is active', () => {
    const html = renderToString(
      <Tabs value="preferences">
        <TabsList aria-label="后台分区">
          <TabsTrigger value="menus">食谱与传图</TabsTrigger>
          <TabsTrigger value="preferences">偏好与推送</TabsTrigger>
        </TabsList>
        <TabsContent value="menus" forceMount hidden>
          <div>食谱面板</div>
        </TabsContent>
        <TabsContent value="preferences">
          <div>偏好面板</div>
        </TabsContent>
      </Tabs>,
    );

    expect(html).toContain('data-state="inactive"');
    expect(html).toContain('hidden=""');
    expect(html).toContain('偏好面板');
  });

  it('renders Plan 1 preference pills (过敏 / 不爱吃 / 爱吃) and safe swap hints inside AdminWeekPreview', () => {
    const weeksWithDietaryHits: AdminWeekResponse[] = [
      {
        ...SAMPLE_PUBLISHED_WEEKS[0]!,
        week: {
          ...SAMPLE_PUBLISHED_WEEKS[0]!.week,
          days: [
            {
              date: '2026-12-18',
              weekday: 5,
              meals: {
                breakfast: [
                  {
                    name: '番茄煎鸡蛋面',
                    allergyAlt: null,
                    note: null,
                    truncated: false,
                  },
                  {
                    name: '菠萝包',
                    allergyAlt: '原味小馒头',
                    note: null,
                    truncated: false,
                  },
                  {
                    name: '芒果西米露',
                    allergyAlt: '银耳雪梨汤',
                    note: null,
                    truncated: false,
                  },
                ],
                morning_snack: null,
                lunch: null,
                afternoon_snack: null,
                dinner: null,
              },
            },
          ],
        },
      },
    ];

    const html = renderToString(
      <AdminMenusTab
        serverTime={Date.parse('2026-12-18T11:30:00+08:00')}
        drafts={[]}
        dailyQuota={{ date: '2026-12-18', used: 1, limit: 20 }}
        publishedWeeks={weeksWithDietaryHits}
        dietaryProfile={{
          likedKeywords: ['煎鸡蛋'],
          dislikeKeywords: ['菠萝'],
          allergyKeywords: ['芒果'],
        }}
        onUploadAndParse={async () => null}
        onPublishDraft={async () => {}}
        onDeleteDraft={async () => {}}
        onGenerateAdvice={async (week) => ({ week, modelUsed: 'deepseek-flash' })}
        onSavePublishedWeek={async () => {}}
        onDeletePublishedWeek={async () => {}}
      />,
    );

    expect(html).toContain('过敏 · 芒果');
    expect(html).toContain('原菜含过敏食材「芒果」，可更换替代：银耳雪梨汤');
    expect(html).toContain('不爱吃');
    expect(html).toContain('原菜命中不爱吃「菠萝」，可选替代菜：原味小馒头');
    expect(html).toContain('爱吃');
  });
});
