import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ActionButton } from '@/components/arc/action-button/action-button';
import { TagInput } from '@/components/arc/tag-input/tag-input';
import { buildDietaryProfileKey } from '@kabu-menu/shared';
import {
  sanitizeDietaryProfile,
  type AdminDietaryProfile,
} from '../lib/admin-settings.js';
import styles from './AdminDietaryTab.module.css';
import { BrickCard } from './BrickCard.js';

export interface AdminDietaryTabProps {
  dietaryProfile: AdminDietaryProfile;
  onSaveDietaryProfile: (
    profile: AdminDietaryProfile,
    options: { hadDietaryChanges: boolean },
  ) => Promise<void>;
}

export function AdminDietaryTab({
  dietaryProfile,
  onSaveDietaryProfile,
}: AdminDietaryTabProps) {
  const [likedKeywords, setLikedKeywords] = useState<string[]>([
    ...dietaryProfile.likedKeywords,
  ]);
  const [allergyKeywords, setAllergyKeywords] = useState<string[]>([
    ...dietaryProfile.allergyKeywords,
  ]);
  const [dislikeKeywords, setDislikeKeywords] = useState<string[]>([
    ...dietaryProfile.dislikeKeywords,
  ]);

  const serverDietaryKey = buildDietaryProfileKey(dietaryProfile);
  const prevDietaryKeyRef = useRef(serverDietaryKey);

  useEffect(() => {
    if (prevDietaryKeyRef.current === serverDietaryKey) {
      return;
    }
    prevDietaryKeyRef.current = serverDietaryKey;
    setLikedKeywords([...dietaryProfile.likedKeywords]);
    setAllergyKeywords([...dietaryProfile.allergyKeywords]);
    setDislikeKeywords([...dietaryProfile.dislikeKeywords]);
  }, [serverDietaryKey, dietaryProfile]);

  const cleanDraftProfile = () =>
    sanitizeDietaryProfile({
      allergyKeywords,
      dislikeKeywords,
      likedKeywords,
    });

  const hasDietaryChanges =
    buildDietaryProfileKey(cleanDraftProfile()) !== serverDietaryKey;

  const performSaveDietary = async () => {
    const cleaned = cleanDraftProfile();
    const hadDietaryChanges = hasDietaryChanges;

    await onSaveDietaryProfile(cleaned, { hadDietaryChanges });
    setLikedKeywords(cleaned.likedKeywords);
    setAllergyKeywords(cleaned.allergyKeywords);
    setDislikeKeywords(cleaned.dislikeKeywords);
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void performSaveDietary();
  };

  return (
    <div className={styles.stack}>
      <BrickCard
        as="form"
        tone="red"
        studs={4}
        onSubmit={handleSubmit}
        bodyClassName={styles.formBody}
        header={
          <div className={styles.brickHeader}>
            <h2 className={styles.brickTitle}>宝宝饮食档案</h2>
            <span className={styles.brickMeta}>保存后自动同步 AI</span>
          </div>
        }
      >
        <p className={styles.sectionDesc}>
          配置爱吃做法、不爱吃做法与过敏红线，保存后自动同步 AI 食谱标签、推送提醒与回家营养建议
        </p>

        <TagInput
          label="❤️ 爱吃 / 偏爱做法"
          value={likedKeywords}
          onValueChange={(next) =>
            setLikedKeywords(
              next.map((item) => item.trim().slice(0, 36)).filter(Boolean).slice(0, 30),
            )
          }
          placeholder="输入后按回车，例如：煎鸡蛋、清蒸虾、通心粉"
          description="首页展示红心「爱吃」标签；在园没吃好时 AI 晚餐建议会优先从中挑选搭配"
        />

        <TagInput
          label="😣 不爱吃 / 挑食做法"
          value={dislikeKeywords}
          onValueChange={(next) =>
            setDislikeKeywords(
              next.map((item) => item.trim().slice(0, 36)).filter(Boolean).slice(0, 30),
            )
          }
          placeholder="输入后按回车，例如：清水蛋、菠萝、肥肉"
          description="支持具体做法（如填「清水蛋」会由 AI 标出清水鹌鹑蛋/白煮蛋，不误伤煎鸡蛋；若菜名直接包含该词也会兜底标出）"
        />

        <TagInput
          label="🚨 过敏食材（安全红线）"
          value={allergyKeywords}
          onValueChange={(next) =>
            setAllergyKeywords(
              next.map((item) => item.trim().slice(0, 36)).filter(Boolean).slice(0, 30),
            )
          }
          placeholder="输入后按回车，例如：芒果、牛奶（无则留空）"
          description="首页红标强预警；AI 自动识别同源衍生品（如牛奶→奶油/芝士/酸奶）并严格规避"
        />

        <div className={styles.actions}>
          <ActionButton
            label={hasDietaryChanges ? '保存并同步 AI 食谱分析' : '保存饮食档案'}
            pendingLabel={
              hasDietaryChanges
                ? '正在重新分析本周菜品喜好与回家建议…'
                : '正在保存…'
            }
            successLabel={
              hasDietaryChanges ? '已保存并同步食谱' : '已保存饮食档案'
            }
            onAction={performSaveDietary}
          />
        </div>
      </BrickCard>
    </div>
  );
}
