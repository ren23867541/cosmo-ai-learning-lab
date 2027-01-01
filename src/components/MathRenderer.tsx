import React, { useMemo } from 'react';
import { renderMathText } from '../lib/mathRender';

interface MathRendererProps {
  text: string | null | undefined;
  className?: string;
  as?: 'div' | 'p' | 'span' | 'pre';
  fallbackText?: string;
  'data-testid'?: string;
}

/**
 * Safe KaTeX renderer component for mixed Chinese/math text ($...$ and $$...$$).
 * Plain text without `$` renders directly without innerHTML overhead.
 * Malformed or unsafe LaTeX degrades to escaped text + visible error badge, never throws.
 */
export const MathRenderer: React.FC<MathRendererProps> = ({
  text,
  className,
  as = 'span',
  fallbackText = '',
  'data-testid': testId,
}) => {
  const source = text && text.length > 0 ? text : fallbackText;
  const hasDollar = source.includes('$');

  const rendered = useMemo(() => {
    if (!hasDollar) return null;
    return renderMathText(source);
  }, [source, hasDollar]);

  const Tag = as;

  if (!hasDollar || !rendered) {
    return (
      <Tag className={className} data-testid={testId}>
        {source}
      </Tag>
    );
  }

  return (
    <Tag
      className={className ? `math-renderer ${className}` : 'math-renderer'}
      data-testid={testId}
      data-math-has-error={rendered.hasError ? 'true' : 'false'}
      dangerouslySetInnerHTML={{ __html: rendered.html }}
    />
  );
};
