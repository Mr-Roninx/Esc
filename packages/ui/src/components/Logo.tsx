import React from 'react'

export interface LogoProps {
  variant?: 'horizontal' | 'mark' | 'banner' | 'mark-light'
  height?: number | string
  width?: number | string
  className?: string
  alt?: string
}

export const Logo: React.FC<LogoProps> = ({
  variant = 'horizontal',
  height = 36,
  width,
  className = '',
  alt = 'Esc — Engineering Session Context',
}) => {
  let src = '/logo.svg'
  if (variant === 'mark') src = '/logo-mark.svg'
  else if (variant === 'mark-light') src = '/logo-mark-light.svg'
  else if (variant === 'banner') src = '/logo-banner.svg'

  return (
    <img
      src={src}
      alt={alt}
      height={height}
      width={width}
      className={`esc-logo esc-logo-${variant} ${className}`}
      style={{
        display: 'inline-block',
        verticalAlign: 'middle',
        height: typeof height === 'number' ? `${height}px` : height,
        width: width ? (typeof width === 'number' ? `${width}px` : width) : 'auto',
      }}
    />
  )
}

export default Logo
