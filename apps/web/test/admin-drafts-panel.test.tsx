import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  buildDietaryProfileKey,
  type AdminWeekResponse,
  type MenuDraftResponse,
  type PublicSettings,
  type PushChannelStatus,
  type PushSettings,
} from '@kabu-menu/shared';
import { AdminDietaryTab } from '../src/components/AdminDietaryTab.js';
import {
  AdminMenusTab,
  mergePolledAdviceIntoLocalDraft,
} from '../src/components/AdminMenusTab.js';
import {
  AdminSystemTab,
  PushDeliveryLogList,
} from '../src/components/AdminSystemTab.js';
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '../src/components/ui/tabs.js';
import {
  mergeDietaryProfileIntoSettings,
  mergeSiteSettingsIntoSettings,
  sanitizeDietaryProfile,
} from '../src/lib/admin-settings.js';
import { ADMIN_TAB_ITEMS } from '../src/pages/AdminPage.js';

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
  childNickname: '小满',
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
  publicBaseUrl: 'https://kabu-menu.ethan-snacks.top',
};

describe('3-Tab Admin Console (AdminMenusTab, AdminDietaryTab & AdminSystemTab)', () => {
  it('defines three domain-separated tabs: menus, dietary, and system', () => {
    expect(ADMIN_TAB_ITEMS).toEqual([
      { value: 'menus', label: '食谱管理' },
      { value: 'dietary', label: '宝宝饮食' },
      { value: 'system', label: '系统设置' },
    ]);
  });

  it('sanitizes dietary keywords with allergy > dislike > liked precedence and preserves domain isolation on merge', () => {
    const cleaned = sanitizeDietaryProfile({
      allergyKeywords: [' 芒果 ', '芒果', ''],
      dislikeKeywords: ['芒果', '菠萝', '菠萝'],
      likedKeywords: ['芒果', '菠萝', '煎鸡蛋', ' 煎鸡蛋 '],
    });

    expect(cleaned).toEqual({
      allergyKeywords: ['芒果'],
      dislikeKeywords: ['菠萝'],
      likedKeywords: ['煎鸡蛋'],
    });

    const updatedDietary = mergeDietaryProfileIntoSettings(SAMPLE_SETTINGS, {
      likedKeywords: ['煎鸡蛋', '通心粉'],
      dislikeKeywords: ['菠萝'],
      allergyKeywords: ['芒果'],
    });
    expect(updatedDietary.siteTitle).toBe(SAMPLE_SETTINGS.siteTitle);
    expect(updatedDietary.cutoffHour).toBe(SAMPLE_SETTINGS.cutoffHour);
    expect(updatedDietary.hideSchoolName).toBe(SAMPLE_SETTINGS.hideSchoolName);
    expect(updatedDietary.likedKeywords).toEqual(['煎鸡蛋', '通心粉']);

    const updatedSite = mergeSiteSettingsIntoSettings(SAMPLE_SETTINGS, {
      siteTitle: '   ',
      childNickname: '  豆豆  ',
      cutoffHour: 29,
      hideSchoolName: false,
    });
    expect(updatedSite.siteTitle).toBe('宝宝每日食谱');
    expect(updatedSite.childNickname).toBe('豆豆');
    expect(updatedSite.cutoffHour).toBe(23);
    expect(updatedSite.hideSchoolName).toBe(false);
    // Saving site settings must keep the dietary profile key identical so backend AI sync is not triggered
    expect(buildDietaryProfileKey(updatedSite)).toBe(
      buildDietaryProfileKey(SAMPLE_SETTINGS),
    );
  });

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

  it('renders AdminDietaryTab exclusively with three-track dietary profile inputs and no system/push controls', () => {
    const html = renderToString(
      <AdminDietaryTab
        dietaryProfile={{
          likedKeywords: SAMPLE_SETTINGS.likedKeywords,
          dislikeKeywords: SAMPLE_SETTINGS.dislikeKeywords,
          allergyKeywords: SAMPLE_SETTINGS.allergyKeywords,
        }}
        onSaveDietaryProfile={async () => {}}
      />,
    );

    expect(html).toContain('data-brick-tone="red"');
    expect(html).toContain('宝宝饮食档案');
    expect(html).toContain('❤️ 爱吃 / 偏爱做法');
    expect(html).toContain('😣 不爱吃 / 挑食做法');
    expect(html).toContain('🚨 过敏食材（安全红线）');
    expect(html).toContain('保存饮食档案');
    expect(html).not.toContain('站点标题');
    expect(html).not.toContain('放学切日整点');
    expect(html).not.toContain('每日双时段推送');
    expect(html).not.toContain('家庭免密分享链接');
  });

  it('renders AdminSystemTab with push schedules, log modal trigger, site settings, and family share link without dietary inputs', () => {
    const sampleLogs = [
      {
        id: 1,
        targetDate: '2026-12-18',
        channel: 'bark' as const,
        triggerType: 'morning_today' as const,
        status: 'sent' as const,
        detail: 'sent 1 device',
        sentAt: '2026-12-18T01:00:00.000Z',
      },
    ];
    const html = renderToString(
      <AdminSystemTab
        siteSettings={{
          siteTitle: SAMPLE_SETTINGS.siteTitle,
          childNickname: SAMPLE_SETTINGS.childNickname,
          cutoffHour: SAMPLE_SETTINGS.cutoffHour,
          hideSchoolName: SAMPLE_SETTINGS.hideSchoolName,
        }}
        pushSettings={SAMPLE_PUSH_SETTINGS}
        channelStatus={SAMPLE_CHANNEL_STATUS}
        recentLogs={sampleLogs}
        familyPassEnabled
        familyShareUrl="https://kabu-menu.ethan-snacks.top/?k=demo"
        testing={false}
        lastTestResult={null}
        onSaveSiteSettings={async () => {}}
        onSavePushSettings={async () => {}}
        onSendTestPush={async () => {}}
      />,
    );

    expect(html).toContain('data-brick-tone="blue"');
    expect(html).toContain('data-brick-tone="indigo"');
    expect(html).toContain('data-brick-plate-header="true"');
    expect(html).toContain('前一晚明日食谱预告');
    expect(html).toContain('当日在园食谱与放学备餐建议');
    expect(html).toContain('推送记录 (1)');
    expect(html).not.toContain('sent 1 device');
    expect(html).toContain('当日推送时间');
    expect(html).toContain('站点基础设置');
    expect(html).toContain('站点标题');
    expect(html).toContain('宝贝昵称（选填）');
    expect(html).toContain('放学切日整点');
    expect(html).toContain('公开页面隐藏幼儿园名称');
    expect(html).toContain('保存站点设置');
    expect(html).toContain('家庭免密分享链接');
    expect(html).toContain('<span>复制家庭免密分享链接</span>');
    expect(html).toContain('Bark (iOS)');
    expect(html).not.toContain('WxPusher');
    expect(html).not.toContain('❤️ 爱吃 / 偏爱做法');
    expect(html).not.toContain('🚨 过敏食材（安全红线）');

    const logListHtml = renderToString(
      <PushDeliveryLogList recentLogs={sampleLogs} />,
    );
    expect(logListHtml).toContain('2026-12-18');
    expect(logListHtml).toContain('当日食谱与备餐建议');
    expect(logListHtml).toContain('sent 1 device');
    expect(logListHtml).toContain('已发送');
  });

  it('marks force-mounted menus and system tabpanels as hidden and inactive when dietary tab is active', () => {
    const html = renderToString(
      <Tabs value="dietary">
        <TabsList aria-label="后台分区">
          {ADMIN_TAB_ITEMS.map((tab) => (
            <TabsTrigger key={tab.value} value={tab.value}>
              {tab.label}
            </TabsTrigger>
          ))}
        </TabsList>
        <TabsContent value="menus" forceMount hidden>
          <div>食谱面板</div>
        </TabsContent>
        <TabsContent value="dietary">
          <div>饮食偏好面板</div>
        </TabsContent>
        <TabsContent value="system" forceMount hidden>
          <div>推送与系统面板</div>
        </TabsContent>
      </Tabs>,
    );

    expect(html).toContain('data-state="inactive"');
    expect(html).toContain('hidden=""');
    expect(html).toContain('饮食偏好面板');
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
    expect(html).toContain('data-verdict="disliked"');
    expect(html).toContain('不喜欢：命中「菠萝」');
    expect(html).toContain('原菜命中不爱吃「菠萝」，可选替代菜：原味小馒头');
    expect(html).toContain('data-verdict="liked"');
    expect(html).toContain('喜欢：命中「煎鸡蛋」');
  });

  it('shows running and failed AI advice status in AdminWeekPreview and merges polled advice without clobbering local typo edits', () => {
    const runningDraft: MenuDraftResponse = {
      ...SAMPLE_DRAFT,
      adviceStatus: 'running',
    };
    const html = renderToString(
      <AdminMenusTab
        serverTime={Date.parse('2026-12-18T11:30:00+08:00')}
        drafts={[runningDraft]}
        dailyQuota={{ date: '2026-12-18', used: 2, limit: 20 }}
        publishedWeeks={[]}
        onUploadAndParse={async () => runningDraft}
        onPublishDraft={async () => {}}
        onDeleteDraft={async () => {}}
        onGenerateAdvice={async (week) => ({ week, modelUsed: 'deepseek-flash' })}
        onSavePublishedWeek={async () => {}}
        onDeletePublishedWeek={async () => {}}
      />,
    );
    expect(html).toContain('AI 正在生成回家营养解读与菜品喜好分析');

    const failedDraft: MenuDraftResponse = {
      ...SAMPLE_DRAFT,
      adviceStatus: 'failed',
      adviceError: '上游模型 504 超时',
    };
    const failedHtml = renderToString(
      <AdminMenusTab
        serverTime={Date.parse('2026-12-18T11:30:00+08:00')}
        drafts={[failedDraft]}
        dailyQuota={{ date: '2026-12-18', used: 2, limit: 20 }}
        publishedWeeks={[]}
        onUploadAndParse={async () => failedDraft}
        onPublishDraft={async () => {}}
        onDeleteDraft={async () => {}}
        onGenerateAdvice={async (week) => ({ week, modelUsed: 'deepseek-flash' })}
        onSavePublishedWeek={async () => {}}
        onDeletePublishedWeek={async () => {}}
      />,
    );
    expect(failedHtml).toContain('AI 回家营养建议暂未生成（上游模型 504 超时）');
    expect(failedHtml).toContain('重算回家建议');

    // Merge polled server advice into locally edited draft: unmodified dish gets dietaryFlags, modified day keeps local dish name
    const serverEnriched = {
      ...SAMPLE_DRAFT.week,
      days: [
        {
          ...SAMPLE_DRAFT.week.days[0]!,
          homeAdvice: {
            headline: '宜补绿叶菜',
            summary: '测试建议',
            shouldEat: ['清炒油菜'],
            avoidOrLess: ['少吃油炸'],
          },
          meals: {
            ...SAMPLE_DRAFT.week.days[0]!.meals,
            breakfast: [
              {
                name: '皮蛋瘦肉粥',
                allergyAlt: null,
                note: null,
                truncated: false,
                dietaryFlags: {
                  likedHits: ['瘦肉粥'],
                  dislikeHits: [],
                  allergyHits: [],
                  altLikedHits: [],
                  altDislikeHits: [],
                  altAllergyHits: [],
                  profileHash: 'v2:test',
                },
              },
            ],
          },
        },
      ],
    };

    const localEdited = {
      ...SAMPLE_DRAFT.week,
      days: [
        {
          ...SAMPLE_DRAFT.week.days[0]!,
          meals: {
            ...SAMPLE_DRAFT.week.days[0]!.meals,
            lunch: [
              {
                name: '清蒸龙利鱼', // admin edited typo locally!
                allergyAlt: null,
                note: null,
                truncated: false,
              },
            ],
          },
        },
      ],
    };

    const merged = mergePolledAdviceIntoLocalDraft(localEdited, serverEnriched);
    // Preserves local typo edit on lunch
    expect(merged.days[0]?.meals.lunch?.[0]?.name).toBe('清蒸龙利鱼');
    // Adopts newly arrived dietaryFlags on unmodified breakfast dish
    expect(merged.days[0]?.meals.breakfast?.[0]?.dietaryFlags?.likedHits).toEqual([
      '瘦肉粥',
    ]);
    // Does NOT adopt stale server homeAdvice for the locally modified day
    expect(merged.days[0]?.homeAdvice).toBeUndefined();
  });

  it('renders inline running status and failed error alerts in Zone C for published weeks', () => {
    const runningPublished: AdminWeekResponse[] = [
      {
        ...SAMPLE_PUBLISHED_WEEKS[0]!,
        adviceStatus: 'running',
        adviceError: null,
      },
    ];
    const runningHtml = renderToString(
      <AdminMenusTab
        serverTime={Date.parse('2026-12-18T11:30:00+08:00')}
        drafts={[]}
        dailyQuota={null}
        publishedWeeks={runningPublished}
        onUploadAndParse={async () => SAMPLE_DRAFT}
        onPublishDraft={async () => {}}
        onDeleteDraft={async () => {}}
        onGenerateAdvice={async (week) => ({ week, modelUsed: 'deepseek-flash' })}
        onRegeneratePublishedAdvice={async () => {}}
        onSavePublishedWeek={async () => {}}
        onDeletePublishedWeek={async () => {}}
      />,
    );
    expect(runningHtml).toContain('AI 正在后台重算回家营养建议');
    expect(runningHtml).toContain('AI 正在生成回家营养解读与菜品喜好分析');

    const failedPublished: AdminWeekResponse[] = [
      {
        ...SAMPLE_PUBLISHED_WEEKS[0]!,
        adviceStatus: 'failed',
        adviceError: '模型返回了空正文（finishReason=length）',
      },
    ];
    const failedHtml = renderToString(
      <AdminMenusTab
        serverTime={Date.parse('2026-12-18T11:30:00+08:00')}
        drafts={[]}
        dailyQuota={null}
        publishedWeeks={failedPublished}
        onUploadAndParse={async () => SAMPLE_DRAFT}
        onPublishDraft={async () => {}}
        onDeleteDraft={async () => {}}
        onGenerateAdvice={async (week) => ({ week, modelUsed: 'deepseek-flash' })}
        onRegeneratePublishedAdvice={async () => {}}
        onSavePublishedWeek={async () => {}}
        onDeletePublishedWeek={async () => {}}
      />,
    );
    expect(failedHtml).toContain('AI 回家营养建议生成未完成');
    expect(failedHtml).toContain('模型返回了空正文（finishReason=length）');
  });
});
