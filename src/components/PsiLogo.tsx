import { useEffect, useState } from 'react';

interface PsiLogoProps {
  variant?: 'mark' | 'full';
  className?: string;
  customLogoUrl?: string | null;
  forceLight?: boolean;
}

const HEAD_PATH =
  'M68 27C52 27 40 37 40 50C40 59 43 66 47 72C41 69 36 65 32 59C35 72 44 80 54 83L68 98C81 84 96 73 115 65L78 51C70 53 58 53 57 46C56 40 62 36 72 36C68 34 67 30 68 27ZM70 62L77 60L80 71Z';

const BODY_PATH =
  'M50 145C59 115 76 89 103 75L134 88Q149 102 157 119H153Q146 106 138 97L158 145H137L130 128L84 116L72 145H50Z';

const WORDMARK_P =
  'M39 158H78C83.5 158 87 161.5 87 167V180C87 185.5 83.5 189 78 189H49V200H39ZM49 166.5V180.5H75C77 180.5 78 179.5 78 177.5V169.5C78 167.5 77 166.5 75 166.5Z';

const WORDMARK_S =
  'M136 158C141 158 143.5 161 143.5 166.5H106C104 166.5 103 167.5 103 169.5V172C103 174 104 175 106 175H135C140.5 175 144 178.5 144 184V191C144 196.5 140.5 200 135 200H102C97 200 94.5 197 94.5 191.5H132C134 191.5 135 190.5 135 188.5V186.5C135 184.5 134 183.5 132 183.5H103C97.5 183.5 94 180 94 174.5V167C94 161.5 97.5 158 103 158Z';

const WORDMARK_I = 'M151 158H161.5V200H151Z';

export function PsiLogo({
  variant = 'full',
  className = '',
  customLogoUrl,
  forceLight = false,
}: PsiLogoProps) {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [customLogoUrl]);

  if (customLogoUrl && !imgFailed && /^data:image\/(png|jpeg|jpg|webp);base64,/.test(customLogoUrl)) {
    return (
      <img
        src={customLogoUrl}
        alt="Logo PSI Partai Super Tbk."
        className={`object-contain ${variant === 'mark' ? 'h-9 w-9' : 'h-28 w-auto'} ${className}`}
        onError={() => setImgFailed(true)}
      />
    );
  }

  const bodyFill = forceLight ? 'fill-[#000000]' : 'fill-[#000000] dark:fill-[#F3F4F6] print:fill-[#000000]';

  if (variant === 'mark') {
    return (
      <svg
        viewBox="24 20 144 134"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className={`shrink-0 ${className || 'h-9 w-9'}`}
        aria-label="Logo PSI"
      >
        <path fill="#FF000C" fillRule="evenodd" d={HEAD_PATH} />
        <path className={bodyFill} d={BODY_PATH} />
      </svg>
    );
  }

  return (
    <svg
      viewBox="24 20 148 208"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={`shrink-0 select-none ${className || 'h-36 w-auto'}`}
      aria-label="Logo PSI Partai Super Tbk."
    >
      <path fill="#FF000C" fillRule="evenodd" d={HEAD_PATH} />
      <path className={bodyFill} d={BODY_PATH} />
      <path className={bodyFill} fillRule="evenodd" d={WORDMARK_P} />
      <path className={bodyFill} d={WORDMARK_S} />
      <path className={bodyFill} d={WORDMARK_I} />
      <text
        x="100.25"
        y="220"
        textAnchor="middle"
        textLength="122"
        lengthAdjust="spacing"
        fontSize="14.5"
        fontWeight="400"
        className={`font-sans ${bodyFill}`}
      >
        Partai Super Tbk.
      </text>
    </svg>
  );
}
