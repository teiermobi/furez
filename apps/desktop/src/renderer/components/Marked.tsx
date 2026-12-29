import { Fragment, type ReactNode } from 'react';

const asOnCamera = (name: string): ReactNode => <span className="font-medium text-chalk">{name}</span>;

/** A sentence with a name set apart in it; the tables put such a name between two asterisks. */
export function Marked({
  text,
  mark = asOnCamera,
}: {
  text: string;
  mark?: (name: string) => ReactNode;
}): ReactNode {
  return text
    .split('*')
    .map((part, index) => <Fragment key={index}>{index % 2 === 1 ? mark(part) : part}</Fragment>);
}
