import type { EffectiveSource } from '$lib/types/graph';

export interface QuickAction {
	id: string;
	label: string;
	prompt: string;
	kind?: 'merge' | 'default';
}

export function getQuickActionsForSelection(sources: EffectiveSource[]): QuickAction[] {
	if (!sources || sources.length === 0) return [];

	if (sources.length >= 2) {
		return [
			{
				id: 'merge',
				label: '병합',
				prompt: '선택한 노드들의 핵심 내용을 자연스럽게 통합해서 하나로 합쳐줘',
				kind: 'merge'
			},
			{
				id: 'compare',
				label: '비교',
				prompt: '선택한 항목들의 공통점과 차이점을 표로 간결하게 비교해줘'
			}
		];
	}

	const only = sources[0];
	if (only.anchors.length > 0) {
		const lastTag = (only.anchors[only.anchors.length - 1].elementTag ?? '').toLowerCase();
		if (lastTag === 'math') {
			return [
				{
					id: 'math-intuition',
					label: '직관적 해석',
					prompt: '선택한 수식의 의미를 직관적으로 이해할 수 있게 풀어줘'
				},
				{
					id: 'math-derivation',
					label: '유도 과정',
					prompt: '선택한 수식의 유도 과정을 단계별로 설명해줘'
				},
				{
					id: 'math-example',
					label: '예시',
					prompt: '선택한 수식에 구체적인 숫자를 대입한 예시를 보여줘'
				}
			];
		}
		if (lastTag === 'mermaid' || lastTag === 'svg') {
			return [
				{
					id: 'diagram-steps',
					label: '단계별 설명',
					prompt: '선택한 다이어그램의 흐름을 단계별로 쉽게 설명해줘'
				},
				{
					id: 'diagram-expand',
					label: '세부 확장',
					prompt: '선택한 다이어그램을 더 세밀한 하위 단계로 확장해줘'
				},
				{
					id: 'diagram-caveat',
					label: '한계/주의점',
					prompt: '선택한 구조에서 주의해야 할 한계나 병목을 짚어줘'
				}
			];
		}
		if (lastTag === 'pre') {
			return [
				{
					id: 'code-explain',
					label: '코드 설명',
					prompt: '선택한 코드가 동작하는 원리를 핵심 위주로 설명해줘'
				},
				{
					id: 'code-improve',
					label: '개선/예외',
					prompt: '선택한 코드의 엣지 케이스와 개선 방안을 제안해줘'
				}
			];
		}
		return [
			{
				id: 'detail',
				label: '자세히',
				prompt: '선택한 부분을 더 자세히 설명해줘'
			},
			{
				id: 'example',
				label: '예시',
				prompt: '선택한 내용의 구체적인 예시를 들어줘'
			},
			{
				id: 'counter',
				label: '반론/한계',
				prompt: '선택한 주장의 반론이나 한계점을 짚어줘'
			}
		];
	}

	return [
		{
			id: 'deeper',
			label: '더 깊게',
			prompt: '이 노드의 핵심 원리를 한 단계 더 깊게 파고들어 설명해줘'
		},
		{
			id: 'example',
			label: '예시',
			prompt: '이 노드의 내용을 이해하기 쉬운 구체적 예시로 보여줘'
		},
		{
			id: 'summarize',
			label: '요약',
			prompt: '이 노드의 핵심 내용을 간결한 불릿으로 요약해줘'
		}
	];
}
