import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

/** Joins class names. A later one wins over an earlier one for the same property. */
export const cn = (...classes: ClassValue[]): string => twMerge(clsx(classes));
