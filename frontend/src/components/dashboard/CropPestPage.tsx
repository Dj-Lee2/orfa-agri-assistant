import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import CropSearch from './CropSearch'
import PestSearch from './PestSearch'
import { PageFrame, SegmentedControl } from '../system'

type CropPestTab = 'grow' | 'pest'

const TABS: { key: CropPestTab; label: string }[] = [
  { key: 'grow', label: '재배 정보' },
  { key: 'pest', label: '병해충' },
]

export default function CropPestPage() {
  const [searchParams, setSearchParams] = useSearchParams()
  const activeTab: CropPestTab = searchParams.get('tab') === 'pest' ? 'pest' : 'grow'
  // 한 번 연 탭은 숨김 처리만 해서 검색어·작물 필터 상태를 유지한다.
  const [visitedTabs, setVisitedTabs] = useState<CropPestTab[]>([activeTab])

  useEffect(() => {
    setVisitedTabs((tabs) => (tabs.includes(activeTab) ? tabs : [...tabs, activeTab]))
  }, [activeTab])

  const selectTab = (tab: CropPestTab) => {
    setVisitedTabs((tabs) => (tabs.includes(tab) ? tabs : [...tabs, tab]))
    setSearchParams(tab === 'pest' ? { tab: 'pest' } : {}, { replace: true })
  }

  // 보기 전환(눌림 단추 묶음, 탭 아님 — 그래서 아래 두 칸도 tabpanel이 아니다)은 각 탭의 도구 줄 왼쪽(검색칸과 같은 줄)에 — 다른 목록 화면과 같은 자리
  const tabSwitch = (
    <SegmentedControl
      label="작물·병해충 정보 구분"
      value={activeTab}
      onChange={selectTab}
      options={TABS.map((tab) => ({ value: tab.key, label: tab.label }))}
    />
  )

  return (
    <PageFrame title="작물·병해충">
        {visitedTabs.includes('grow') && (
          <div hidden={activeTab !== 'grow'}>
            <CropSearch toolbarStart={tabSwitch} />
          </div>
        )}
        {visitedTabs.includes('pest') && (
          <div hidden={activeTab !== 'pest'}>
            <PestSearch toolbarStart={tabSwitch} />
          </div>
        )}
    </PageFrame>
  )
}
