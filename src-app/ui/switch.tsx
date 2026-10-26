import { Children, cloneElement, isValidElement, PropsWithChildren } from 'react';

interface CaseProps {
  when: boolean | string | number | null;
  break?: boolean;
}

export function Case({ children }: PropsWithChildren<CaseProps>) {
  return <>{children}</>;
}

export function Default({ children }: PropsWithChildren) {
  return <>{children}</>;
}

export function Switch({
  test = true,
  breakOnFirstMatch = false,
  children,
}: PropsWithChildren<{
  test?: boolean | string | number | null;
  breakOnFirstMatch?: boolean;
}>) {
  let breaked = false;
  const activeCases = Children.toArray(children).filter(child => {
    if (breaked) {
      return false;
    }

    if (!isValidElement<CaseProps>(child)) {
      return;
    }

    if (child.type === Case && child.props.when === test) {
      if (child.props.break || breakOnFirstMatch) {
        breaked = true;
      }
      return true;
    }

    return false;
  });

  const [defaultCase] = Children.toArray(children).filter(child => {
    if (!isValidElement(child)) {
      return;
    }
    return child.type === Default;
  });

  if (activeCases.length === 0 && defaultCase && isValidElement(defaultCase)) {
    return cloneElement(defaultCase);
  }

  return <>{activeCases}</>;
}

Switch.Case = Case;
Switch.Default = Default;
