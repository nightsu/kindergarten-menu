import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  resolveDayHomeGuide,
  type MenuDay,
  type MenuWeek,
  type TargetResolution,
} from '@kabu-menu/shared';
import { AdminWeekEditor } from '../src/components/AdminWeekEditor.js';
import { CalendarHeaderCard } from '../src/components/CalendarHeaderCard.js';
import { HomeAdviceBar } from '../src/components/HomeAdviceBar.js';
import { MealCard } from '../src/components/MealCard.js';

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

    expect(html).toContain('今日在园食谱');
    expect(html).toContain('12/14');
    expect(html).toContain('12/18');
    expect(html).toContain('2026. 12. 14-2026. 12. 18');
    expect(html).toContain('周五 12/18');
    expect(html).toContain('今');
  });

  it('renders MealCard with time-of-day slot tint, explicit allergyAlt/note text badges, and compact unserved dinner strip', () => {
    const lunchHtml = renderToString(
      <MealCard
        slot="lunch"
        dishes={SAMPLE_DAY.meals.lunch}
        dislikeKeywords={['菠萝']}
        isActiveSlot
      />,
    );
    expect(lunchHtml).toContain('data-slot="lunch"');
    expect(lunchHtml).toContain('正餐主食');
    expect(lunchHtml).toContain('当前餐次');
    expect(lunchHtml).toContain('含「菠萝」');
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
    expect(breakfastHtml).toContain('晨光早餐');
    expect(breakfastHtml).toContain('园方标注：健脾养胃');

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

  it('renders AdminWeekEditor with one-click generate advice button, edit control, and active day HomeAdvice preview', () => {
    const html = renderToString(
      <AdminWeekEditor
        initialMonday="2026-12-14"
        initialWeek={SAMPLE_WEEK}
        publishedWeeks={[]}
        onGenerateAdvice={async (week) => ({ week, modelUsed: 'deepseek-flash' })}
        onSave={async () => {}}
      />,
    );

    expect(html).toContain('一键生成本周回家营养建议');
    expect(html).toContain('当日回家营养建议');
    expect(html).toContain('宜补清蒸鱼虾与绿叶菜 · 晚餐少吃猪肉重油');
    expect(html).toContain('编辑建议');
    expect(html).toContain('清空当日建议');
  });
});
