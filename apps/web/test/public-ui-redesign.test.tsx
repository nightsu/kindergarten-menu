import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  buildDietaryProfileKey,
  matchDietaryProfile,
  resolveDayHomeGuide,
  type MenuDay,
  type MenuWeek,
  type PublicWeekResponse,
  type TargetResolution,
  type WeekSummary,
} from '@kabu-menu/shared';
import {
  reconcileWeeksCacheWithBootstrap,
  resolveSelectedDayHomeAdviceTarget,
} from '../src/App.js';
import { BentoMealGrid } from '../src/components/BentoMealGrid.js';
import { BrickCard } from '../src/components/BrickCard.js';
import { CalendarHeaderCard } from '../src/components/CalendarHeaderCard.js';
import { HomeAdviceBar } from '../src/components/HomeAdviceBar.js';
import { MealCard } from '../src/components/MealCard.js';
import {
  PreferenceGlyph,
  buildPreferenceExplanation,
  computeClampedPopoverStyle,
} from '../src/components/PreferenceGlyph.js';
import { Alert } from '../src/components/ui/alert.js';
import { Badge } from '../src/components/ui/badge.js';
import { Button } from '../src/components/ui/button.js';
import { ConfirmButton } from '../src/components/ui/confirm-button.js';
import { CopyButton } from '../src/components/ui/copy-button.js';
import { DatePicker } from '../src/components/ui/date-picker.js';
import { FileDropzone } from '../src/components/ui/file-dropzone.js';
import { SegmentedControl } from '../src/components/ui/segmented-control.js';
import { TagInput } from '../src/components/ui/tag-input.js';
import { ThemeSwitch } from '../src/components/ui/theme-switch.js';
import { UsageMeter } from '../src/components/ui/usage-meter.js';
import {
  consumeAdviceParamFromUrl,
  readUrlSelection,
  syncUrlSelection,
} from '../src/lib/url.js';

const SAMPLE_DAY: MenuDay = {
  date: '2026-12-18',
  weekday: 5,
  meals: {
    breakfast: [
      {
        name: '小米南瓜粥',
        allergyAlt: null,
        note: '健脾养胃',
        truncated: false,
      },
    ],
    morning_snack: [
      { name: '香蕉', allergyAlt: null, note: null, truncated: false },
    ],
    lunch: [
      {
        name: '菠萝咕咾肉',
        allergyAlt: '番茄炒肉丝',
        note: null,
        truncated: false,
      },
    ],
    afternoon_snack: [
      {
        name: '冰糖雪梨水',
        allergyAlt: null,
        note: '生津止咳',
        truncated: false,
      },
    ],
    dinner: null,
  },
  homeAdvice: {
    headline: '宜补清蒸鱼虾与绿叶菜 · 晚餐少吃猪肉重油',
    summary: '今日在园主食与猪肉类充足，水产蛋白与深色绿叶菜偏少。',
    shouldEat: [
      '清蒸鲈鱼或白灼虾（补优质水产蛋白与 DHA）',
      '蒜蓉西兰花或清炒菠菜（补深色绿叶菜维 C）',
    ],
    avoidOrLess: ['今晚尽量少吃油炸或红烧猪肉类主菜'],
  },
};

const SAMPLE_WEEK: MenuWeek = {
  schemaVersion: 1,
  weekStart: '2026-12-14',
  weekEnd: '2026-12-18',
  headerDateText: '2026. 12. 14-2026. 12. 18',
  schoolName: '阳光森林示例幼儿园',
  days: [SAMPLE_DAY],
};

const SAMPLE_RESOLUTION: TargetResolution = {
  todayDate: '2026-12-18',
  targetDate: '2026-12-18',
  targetWeekStart: '2026-12-14',
  reason: 'today',
  bannerText: '今日在园食谱',
  todayPublished: true,
  canPeekToday: false,
  activeMealSlot: 'lunch',
};

describe('Public H5 UI redesign & Admin HomeAdvice controls', () => {
  it('renders unified CalendarHeaderCard with status, week range, and embedded DayTabs', () => {
    const html = renderToString(
      <CalendarHeaderCard
        resolution={SAMPLE_RESOLUTION}
        week={SAMPLE_WEEK}
        currentDay={SAMPLE_DAY}
        selectedDate="2026-12-18"
        tomorrowDate="2026-12-19"
        isViewingDefaultTarget
        isPeekingToday={false}
        prevWeek={null}
        nextWeek={null}
        weekLoading={false}
        onSelectWeek={() => {}}
        onSelectDay={() => {}}
        onPeekToday={() => {}}
        onReturnToTarget={() => {}}
      />,
    );

    expect(html).toContain('data-brick-module="calendar-header"');
    expect(html).toContain('data-brick-day-tile="true"');
    expect(html).toContain('aria-checked="true"');
    expect(html).toContain('今日在园食谱');
    expect(html).toContain('12/14');
    expect(html).toContain('12/18');
    expect(html).toContain('2026. 12. 14-2026. 12. 18');
    expect(html).toContain('周五 12/18');
    expect(html).toContain('今');
  });

  it('renders MealCard with Plan A dish category chips, 5-tier textless face icon badges (Laugh/Smile/Meh/Frown/ShieldAlert), and compact unserved dinner strip', () => {
    const conflictProfile = {
      likedKeywords: ['煎荷包蛋', '红烧肉', '牛肉'],
      allergyKeywords: ['鳕鱼'],
      dislikeKeywords: ['菠萝', '鹌鹑蛋', '香菜'],
    };
    const conflictHash = buildDietaryProfileKey(conflictProfile);
    const lunchHtml = renderToString(
      <MealCard
        slot="lunch"
        dishes={[
          ...SAMPLE_DAY.meals.lunch!,
          {
            name: '清蒸鳕鱼',
            allergyAlt: '嫩滑蒸蛋',
            note: null,
            truncated: false,
          },
          {
            name: '番茄煎荷包蛋',
            allergyAlt: null,
            note: null,
            truncated: false,
          },
          {
            name: '鹌鹑蛋红烧肉',
            allergyAlt: '番茄炒蛋',
            note: null,
            truncated: false,
            dietaryFlags: {
              likedHits: ['红烧肉'],
              dislikeHits: ['鹌鹑蛋'],
              allergyHits: [],
              altLikedHits: [],
              altDislikeHits: [],
              altAllergyHits: [],
              conflictResolution: 'maybe_liked',
              profileHash: conflictHash,
            },
          },
          {
            name: '香菜碎拌牛肉',
            allergyAlt: null,
            note: null,
            truncated: false,
            dietaryFlags: {
              likedHits: ['牛肉'],
              dislikeHits: ['香菜'],
              allergyHits: [],
              altLikedHits: [],
              altDislikeHits: [],
              altAllergyHits: [],
              conflictResolution: 'maybe_disliked',
              profileHash: conflictHash,
            },
          },
        ]}
        likedKeywords={conflictProfile.likedKeywords}
        allergyKeywords={conflictProfile.allergyKeywords}
        dislikeKeywords={conflictProfile.dislikeKeywords}
        isActiveSlot
      />,
    );
    expect(lunchHtml).toContain('data-slot="lunch"');
    expect(lunchHtml).toContain('data-category="meat"');
    expect(lunchHtml).toContain('data-category="seafood"');
    expect(lunchHtml).toContain('data-category="egg_soy"');
    expect(lunchHtml).toContain('正餐主食');
    expect(lunchHtml).toContain('当前餐次');
    // Allergy keeps explicit red text pill
    expect(lunchHtml).toContain('过敏 · 鳕鱼');
    expect(lunchHtml).toContain('lucide-shield-alert');
    // Textless 4-tier custom LEGO minifig stud SVGs with distinct colors & descriptive aria-label/title
    expect(lunchHtml).toContain('data-verdict="disliked"');
    expect(lunchHtml).toContain('不喜欢：命中「菠萝」');
    expect(lunchHtml).toContain('data-lego-face="disliked"');
    expect(lunchHtml).toContain('#56667F');
    expect(lunchHtml).toContain('data-verdict="liked"');
    expect(lunchHtml).toContain('喜欢：命中「煎荷包蛋」');
    expect(lunchHtml).toContain('data-lego-face="liked"');
    expect(lunchHtml).toContain('#F23D6B');
    expect(lunchHtml).toContain('data-verdict="maybe_liked"');
    expect(lunchHtml).toContain('可能喜欢：爱吃「红烧肉」，含「鹌鹑蛋」（可挑出）');
    expect(lunchHtml).toContain('data-lego-face="maybe_liked"');
    expect(lunchHtml).toContain('#2E9E5B');
    expect(lunchHtml).toContain('data-verdict="maybe_disliked"');
    expect(lunchHtml).toContain('可能不喜欢：含「香菜」（虽有「牛肉」）');
    expect(lunchHtml).toContain('data-lego-face="maybe_disliked"');
    expect(lunchHtml).toContain('#F4B400');
    // maybe_liked dish must NOT show negative dislike swap hint
    expect(lunchHtml).not.toContain('原菜命中不爱吃「鹌鹑蛋」');
    expect(lunchHtml).toContain('原菜命中不爱吃「菠萝」');
    expect(lunchHtml).toContain('过敏替代：番茄炒肉丝');

    const breakfastHtml = renderToString(
      <MealCard
        slot="breakfast"
        dishes={SAMPLE_DAY.meals.breakfast}
        dislikeKeywords={[]}
        isActiveSlot={false}
      />,
    );
    expect(breakfastHtml).toContain('data-slot="breakfast"');
    expect(breakfastHtml).toContain('data-category="staple"');
    expect(breakfastHtml).toContain('晨光早餐');
    expect(breakfastHtml).not.toContain('园方标注');
    expect(breakfastHtml).not.toContain('健脾养胃');

    const compactSnackHtml = renderToString(
      <MealCard
        slot="morning_snack"
        dishes={[
          {
            name: '山楂蒸苹果',
            allergyAlt: '时令香蕉泥或蒸雪梨',
            note: '辅助消化，调理脾胃',
            truncated: true,
          },
        ]}
        dislikeKeywords={[]}
        isActiveSlot={false}
        compact
      />,
    );
    expect(compactSnackHtml).not.toContain('园方标注');
    expect(compactSnackHtml).not.toContain('辅助消化');
    expect(compactSnackHtml).toContain('过敏替代：时令香蕉泥或蒸雪梨');
    expect(compactSnackHtml).toContain('原图文字有截断');

    const unservedDinnerHtml = renderToString(
      <MealCard
        slot="dinner"
        dishes={null}
        dislikeKeywords={[]}
        isActiveSlot={false}
      />,
    );
    expect(unservedDinnerHtml).toContain('data-slot="dinner"');
    expect(unservedDinnerHtml).toContain('data-unserved="true"');
    expect(unservedDinnerHtml).toContain('该餐次不供应');

    const servedDinnerHtml = renderToString(
      <MealCard
        slot="dinner"
        dishes={[
          { name: '葱香煎蛋饼', allergyAlt: null, note: null, truncated: false },
        ]}
        dislikeKeywords={[]}
        isActiveSlot={false}
      />,
    );
    expect(servedDinnerHtml).toContain('data-slot="dinner"');
    expect(servedDinnerHtml).toContain('data-brick-tone="indigo"');
    expect(servedDinnerHtml).toContain('在园晚餐');
    expect(servedDinnerHtml).toContain('葱香煎蛋饼');
  });

  it('renders global BrickCard with tone, molded studs, and form polymorphism', () => {
    const html = renderToString(
      <BrickCard
        as="form"
        tone="red"
        studs={4}
        variant="hero"
        header={<span>午餐</span>}
      >
        <p>红烧龙利鱼</p>
      </BrickCard>,
    );

    expect(html).toContain('<form');
    expect(html).toContain('data-brick-tone="red"');
    expect(html).toContain('data-brick-studs="4"');
    expect(html).toContain('data-brick-variant="hero"');
    expect(html).toContain('红烧龙利鱼');
  });

  it('renders Plan A BentoMealGrid with breakfast, hero lunch, paired morning/afternoon snacks, and full dinner brick', () => {
    const fullDay: MenuDay = {
      ...SAMPLE_DAY,
      meals: {
        ...SAMPLE_DAY.meals,
        dinner: [
          { name: '番茄鸡蛋疙瘩汤', allergyAlt: null, note: null, truncated: false },
        ],
      },
    };

    const html = renderToString(
      <BentoMealGrid
        day={fullDay}
        likedKeywords={['疙瘩汤']}
        allergyKeywords={[]}
        dislikeKeywords={['菠萝']}
        activeMealSlot="lunch"
      />,
    );

    expect(html).toContain('data-bento-layout="plan-a"');
    expect(html).toContain('data-bento-pair="snacks"');
    expect(html).toContain('data-brick-tone="yellow"');
    expect(html).toContain('data-brick-tone="red"');
    expect(html).toContain('data-brick-tone="green"');
    expect(html).toContain('data-brick-tone="blue"');
    expect(html).toContain('data-brick-tone="indigo"');
    expect(html).toContain('番茄鸡蛋疙瘩汤');

    // Verify Plan A ordering: breakfast -> lunch (hero) -> paired snacks -> dinner
    const bfIdx = html.indexOf('data-slot="breakfast"');
    const luIdx = html.indexOf('data-slot="lunch"');
    const pairIdx = html.indexOf('data-bento-pair="snacks"');
    const msIdx = html.indexOf('data-slot="morning_snack"');
    const asIdx = html.indexOf('data-slot="afternoon_snack"');
    const dnIdx = html.indexOf('data-slot="dinner"');

    expect(bfIdx).toBeGreaterThan(-1);
    expect(luIdx).toBeGreaterThan(bfIdx);
    expect(pairIdx).toBeGreaterThan(luIdx);
    expect(msIdx).toBeGreaterThan(pairIdx);
    expect(asIdx).toBeGreaterThan(msIdx);
    expect(dnIdx).toBeGreaterThan(asIdx);
  });

  it('renders HomeAdviceBar pill for daytime and after-16:00 tonight modes cleanly', () => {
    const guide = resolveDayHomeGuide(SAMPLE_DAY)!;

    const daytimeHtml = renderToString(
      <HomeAdviceBar
        target={{
          date: SAMPLE_DAY.date,
          weekday: SAMPLE_DAY.weekday,
          isTonightMode: false,
          guide,
        }}
        open={false}
        onOpenChange={() => {}}
      />,
    );
    expect(daytimeHtml).toContain('data-brick-module="home-advice"');
    expect(daytimeHtml).toContain('data-brick-tone="green"');
    expect(daytimeHtml).toContain('回家营养搭档');
    expect(daytimeHtml).toContain('宜补清蒸鱼虾与绿叶菜 · 晚餐少吃猪肉重油');
    expect(daytimeHtml).toContain('详情');

    const tonightHtml = renderToString(
      <HomeAdviceBar
        target={{
          date: SAMPLE_DAY.date,
          weekday: SAMPLE_DAY.weekday,
          isTonightMode: true,
          guide,
        }}
        open={false}
        onOpenChange={() => {}}
      />,
    );
    expect(tonightHtml).toContain('今晚回家吃啥');
    expect(tonightHtml).toContain('（周五放学）');
    expect(tonightHtml).toContain('查看');

    const idleHtml = renderToString(
      <HomeAdviceBar target={null} open={false} onOpenChange={() => {}} />,
    );
    expect(idleHtml).toContain('data-brick-module="home-advice"');
    expect(idleHtml).toContain('data-brick-tone="neutral"');
    expect(idleHtml).toContain('当日暂无在园食谱记录');

    const loadingHtml = renderToString(
      <HomeAdviceBar
        target={null}
        loading
        open={false}
        onOpenChange={() => {}}
      />,
    );
    expect(loadingHtml).toContain('正在同步今日在园食谱与回家搭配建议');
  });

  it('resolves HomeAdviceBar target strictly from the selected day rather than overriding tomorrow with today', () => {
    const emptyProfile = {
      likedKeywords: [],
      allergyKeywords: [],
      dislikeKeywords: [],
    };

    // Selecting Friday (2026-12-18) while today is Thursday (2026-12-17) shows Friday's advice in non-tonight mode
    const tomorrowTarget = resolveSelectedDayHomeAdviceTarget(
      SAMPLE_DAY,
      '2026-12-17',
      emptyProfile,
    );
    expect(tomorrowTarget).not.toBeNull();
    expect(tomorrowTarget?.date).toBe('2026-12-18');
    expect(tomorrowTarget?.weekday).toBe(5);
    expect(tomorrowTarget?.isTonightMode).toBe(false);
    expect(tomorrowTarget?.guide.headline).toBe(
      '宜补清蒸鱼虾与绿叶菜 · 晚餐少吃猪肉重油',
    );

    // Selecting today (2026-12-18) enables tonight mode ("今晚回家吃啥")
    const todayTarget = resolveSelectedDayHomeAdviceTarget(
      SAMPLE_DAY,
      '2026-12-18',
      emptyProfile,
    );
    expect(todayTarget).not.toBeNull();
    expect(todayTarget?.date).toBe('2026-12-18');
    expect(todayTarget?.isTonightMode).toBe(true);

    // Null currentDay returns null
    expect(
      resolveSelectedDayHomeAdviceTarget(null, '2026-12-18', emptyProfile),
    ).toBeNull();
  });

  it('parses ?advice=1 in readUrlSelection and strips it cleanly without disturbing week/day/hash', () => {
    expect(readUrlSelection('?week=2026-12-14&day=2026-12-15&advice=1')).toEqual({
      week: '2026-12-14',
      day: '2026-12-15',
      openAdvice: true,
    });
    expect(readUrlSelection('?week=2026-12-14&day=2026-12-15')).toEqual({
      week: '2026-12-14',
      day: '2026-12-15',
      openAdvice: false,
    });
    expect(readUrlSelection('?advice=0')).toEqual({
      week: null,
      day: null,
      openAdvice: false,
    });

    const replacedUrls: string[] = [];
    const originalWindow = globalThis.window;
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      writable: true,
      value: {
        location: {
          href: 'https://example.test/?week=2026-12-14&day=2026-12-15&advice=1&foo=bar#section',
        },
        history: {
          replaceState: (_data: unknown, _unused: string, url: string) => {
            replacedUrls.push(url);
          },
        },
      },
    });
    try {
      consumeAdviceParamFromUrl();
      expect(replacedUrls).toEqual([
        '/?week=2026-12-14&day=2026-12-15&foo=bar#section',
      ]);

      replacedUrls.length = 0;
      syncUrlSelection('2026-12-14', '2026-12-15');
      expect(replacedUrls).toEqual([
        '/?week=2026-12-14&day=2026-12-15&foo=bar#section',
      ]);
    } finally {
      Object.defineProperty(globalThis, 'window', {
        configurable: true,
        writable: true,
        value: originalWindow,
      });
    }
  });

  it('reconciles weeksCache against refreshed bootstrap summaries: evicts deleted and stale updatedAt weeks while keeping fresh ones', () => {
    const week1Old: PublicWeekResponse = {
      week: SAMPLE_WEEK,
      imageUrl: null,
      updatedAt: '2026-12-14T08:00:00.000Z',
    };
    const week2Fresh: PublicWeekResponse = {
      week: {
        ...SAMPLE_WEEK,
        weekStart: '2026-12-21',
        weekEnd: '2026-12-21',
        days: [{ ...SAMPLE_DAY, date: '2026-12-21', weekday: 1 }],
      },
      imageUrl: null,
      updatedAt: '2026-12-18T10:00:00.000Z',
    };
    const weekDeleted: PublicWeekResponse = {
      week: {
        ...SAMPLE_WEEK,
        weekStart: '2026-12-07',
        weekEnd: '2026-12-07',
        days: [{ ...SAMPLE_DAY, date: '2026-12-07', weekday: 1 }],
      },
      imageUrl: null,
      updatedAt: '2026-12-07T08:00:00.000Z',
    };

    const availableWeeks: WeekSummary[] = [
      {
        weekStart: '2026-12-14',
        weekEnd: '2026-12-18',
        dayDates: ['2026-12-18'],
        imageUrl: null,
        revision: 2,
        updatedAt: '2026-12-14T12:00:00.000Z', // changed!
      },
      {
        weekStart: '2026-12-21',
        weekEnd: '2026-12-21',
        dayDates: ['2026-12-21'],
        imageUrl: null,
        revision: 1,
        updatedAt: '2026-12-18T10:00:00.000Z', // unchanged
      },
    ];

    const { nextCache, staleWeekStarts } = reconcileWeeksCacheWithBootstrap(
      {
        '2026-12-07': weekDeleted,
        '2026-12-14': week1Old,
        '2026-12-21': week2Fresh,
      },
      availableWeeks,
      null,
    );

    expect(nextCache['2026-12-07']).toBeUndefined();
    expect(nextCache['2026-12-14']).toBeUndefined();
    expect(nextCache['2026-12-21']).toBe(week2Fresh);
    expect(staleWeekStarts).toEqual(['2026-12-14']);
  });

  it('PreferenceGlyph opens popover with clamped viewport coordinates and closes cleanly on Escape/outside pointerdown', () => {
    const match = matchDietaryProfile(
      { name: '鹌鹑蛋红烧肉', allergyAlt: null, dietaryFlags: null },
      {
        allergyKeywords: [],
        dislikeKeywords: ['鹌鹑蛋'],
        likedKeywords: ['红烧肉'],
      },
    );
    expect(match.verdict).toBe('maybe_liked');
    expect(buildPreferenceExplanation(match)).toBe(
      '可能喜欢：爱吃「红烧肉」，含「鹌鹑蛋」（可挑出）',
    );

    // Closed SSR state: aria-expanded="false", no role="status" popover
    const closedHtml = renderToString(<PreferenceGlyph match={match} size="md" />);
    expect(closedHtml).toContain('aria-expanded="false"');
    expect(closedHtml).not.toContain('role="status"');

    // Left-edge trigger on 375px mobile viewport clamps left to 8px (never overflows left edge)
    const leftClamped = computeClampedPopoverStyle(
      { left: 10, top: 200, bottom: 226, width: 26 },
      375,
      812,
      200,
    );
    expect(leftClamped).toEqual({ left: '8px', bottom: '618px' });

    // Right-edge trigger on 375px mobile viewport clamps right within [8px, 367px]
    const rightClamped = computeClampedPopoverStyle(
      { left: 345, top: 200, bottom: 226, width: 26 },
      375,
      812,
      200,
    );
    expect(rightClamped).toEqual({ left: '167px', bottom: '618px' });

    // Near top edge (rect.top < 56) flips popover below trigger button
    const flippedBelow = computeClampedPopoverStyle(
      { left: 160, top: 24, bottom: 50, width: 26 },
      375,
      812,
      180,
    );
    expect(flippedBelow).toEqual({ left: '83px', top: '56px' });
  });

  it('renders LEGO × shadcn UI primitives with Chinese-first copy and accessible roles', () => {
    const html = renderToString(
      <div>
        <Button variant="primary">确认发布</Button>
        <Badge tone="success" pill dot>
          本周
        </Badge>
        <Alert tone="danger" title="加载异常">
          请检查网络连接
        </Alert>
        <TagInput
          label="爱吃做法"
          value={['煎鸡蛋', '清蒸虾']}
          onValueChange={() => {}}
        />
        <FileDropzone
          label="拖放或点击选图"
          description="支持 JPG、PNG、WebP"
          onUpload={async () => {}}
        />
        <UsageMeter
          label="今日 AI 识图配额"
          unit=" 次"
          limit={20}
          segments={[{ id: 'used', label: '已用', value: 3 }]}
        />
        <ConfirmButton
          label="丢弃草稿"
          prompt="确认丢弃？"
          onConfirm={() => {}}
        />
        <ThemeSwitch theme="light" iconOnly onThemeChange={() => {}} />
      </div>,
    );

    expect(html).toContain('data-lego-button="primary"');
    expect(html).toContain('确认发布');
    expect(html).toContain('data-lego-badge="success"');
    expect(html).toContain('data-lego-alert="danger"');
    expect(html).toContain('role="alert"');
    expect(html).toContain('煎鸡蛋');
    expect(html).toContain('移除 煎鸡蛋');
    expect(html).toContain('data-lego-dropzone="true"');
    expect(html).toContain('拖放或点击选图');
    expect(html).not.toContain('Uploading');
    expect(html).toContain('role="meter"');
    expect(html).toContain('今日 AI 识图配额');
    expect(html).toContain('剩余 17 次');
    expect(html).toContain('丢弃草稿');
    expect(html).toContain('data-theme-switch="light"');
    expect(html).toContain('切换深色模式');
  });

  it('verifies CopyButton visible label, SegmentedControl roving tabIndex, and DatePicker dialog ARIA attributes', () => {
    const copyHtml = renderToString(
      <CopyButton
        value="https://kabu-menu.ethan-snacks.top/?k=demo"
        label="复制家庭免密分享链接"
      />,
    );
    expect(copyHtml).toContain('aria-label="复制家庭免密分享链接"');
    expect(copyHtml).toContain('<span>复制家庭免密分享链接</span>');

    const segHtml = renderToString(
      <SegmentedControl
        label="周次选择"
        value="w2"
        onValueChange={() => {}}
        options={[
          { value: 'w1', label: '上周' },
          { value: 'w2', label: '本周' },
          { value: 'w3', label: '下周' },
        ]}
      />,
    );
    expect(segHtml).toContain('role="radiogroup"');
    expect(segHtml.match(/tabindex="0"/g)).toHaveLength(1);
    expect(segHtml.match(/tabindex="-1"/g)).toHaveLength(2);
    expect(segHtml).toContain('aria-checked="true" tabindex="0"');

    const dateHtml = renderToString(
      <DatePicker
        label="选择归属周日期"
        value={new Date(2026, 11, 21)}
        onChange={() => {}}
      />,
    );
    expect(dateHtml).toContain('aria-haspopup="dialog"');
    expect(dateHtml).toContain('aria-expanded="false"');
  });
});
