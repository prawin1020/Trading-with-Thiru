'use client';
import { ChevronDown, Plus, X } from 'lucide-react';
import { useState, type KeyboardEvent } from 'react';
import type { FieldInfo, Query } from '../../api/types.ts';
import type { Condition, Value } from '../../query/ast.ts';
import { decimal } from '../../query/print.ts';
import { errorsOf, fieldNamed, readFormula } from '../api.ts';
import { cn } from '../kit/cn.ts';
import { Button, Input, Select } from '../kit/controls.tsx';
import { Popover } from '../kit/overlays.tsx';
import { valueLabel } from '../labels.ts';
import { Toggle } from '../shadcn/toggle.tsx';
import { conditionOf, lineOf, newCondition, newGroup, normal, valueText, withAdded, withField, withOperator, type Line, type Operator } from './edit-tree.ts';
import { FieldList } from './field-list.tsx';

interface Props {
  /** Null for an empty query. */
  tree: Query | null;
  fields: FieldInfo[];
  onChange: (tree: Condition | null) => void;
}

/** The query as lines to click together. It changes the same tree that the text stands for, so the two cannot differ. */
export function Builder({ tree, fields, onChange }: Props) {
  const change = (node: Condition | null) => onChange(node && normal(node));
  const add = (added: Condition) => change(withAdded(tree && condition(tree), added));
  const isGroup = tree?.type === 'and' || tree?.type === 'or';
  return (
    <div className="space-y-2" role="group" aria-label="Query builder">
      {tree && <Node node={condition(tree)} fields={fields} onChange={change} onRemove={() => change(null)} />}
      {!isGroup && (
        <div className="flex gap-2">
          <Button onClick={() => add(newCondition())}>
            <Plus aria-hidden /> Condition
          </Button>
          {tree && (
            <Button onClick={() => add(newGroup('and'))}>
              <Plus aria-hidden /> Group
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

/** The tree without the version that only its root carries. */
const condition = ({ version: _, ...node }: Query): Condition => node;

interface NodeProps {
  /** Its NOT stands in front of the line already. */
  isNegated?: boolean;
  node: Condition;
  fields: FieldInfo[];
  onChange: (node: Condition) => void;
  onRemove: () => void;
}

function Node(props: NodeProps) {
  const { node, fields, onChange, onRemove } = props;
  if (node.type === 'and' || node.type === 'or') return <Group {...props} node={node} />;
  const line = lineOf(node);
  if (line) return <LineEditor {...props} line={line} />;
  const { child } = node as Extract<Condition, { type: 'not' }>;
  return (
    <div className="flex items-start gap-2">
      <NotButton on onClick={() => onChange(child)} />
      <div className="min-w-0 flex-1">
        <Node isNegated node={child} fields={fields} onChange={(changed) => onChange({ type: 'not', child: changed })} onRemove={onRemove} />
      </div>
    </div>
  );
}

function Group({ node, fields, onChange, onRemove }: NodeProps & { node: Extract<Condition, { type: 'and' | 'or' }> }) {
  const set = (children: Condition[]) => (children.length === 0 ? onRemove() : onChange({ ...node, children }));
  return (
    <fieldset className="space-y-2 rounded-md border border-line p-2.5">
      <legend className="sr-only">{node.type === 'and' ? 'All of these must hold' : 'One of these must hold'}</legend>
      <div className="flex items-center gap-2">
        <Select aria-label="How the lines are joined" value={node.type} onChange={(event) => onChange({ ...node, type: event.target.value as 'and' | 'or' })} className="w-44">
          <option value="and">All of these (AND)</option>
          <option value="or">Any of these (OR)</option>
        </Select>
        <Button variant="ghost" onClick={onRemove} aria-label="Remove the group" className="ml-auto px-2">
          <X aria-hidden />
        </Button>
      </div>
      {node.children.map((child, i) => (
        <Node key={i} node={child} fields={fields} onChange={(changed) => set(node.children.with(i, changed))} onRemove={() => set(node.children.toSpliced(i, 1))} />
      ))}
      <div className="flex gap-2">
        <Button onClick={() => set([...node.children, newCondition()])}>
          <Plus aria-hidden /> Condition
        </Button>
        <Button onClick={() => set([...node.children, newGroup(node.type)])}>
          <Plus aria-hidden /> Group
        </Button>
      </div>
    </fieldset>
  );
}

const NotButton = ({ on, onClick }: { on: boolean; onClick: () => void }) => (
  <Toggle variant="outline" size="sm" pressed={on} onPressedChange={onClick} title={on ? 'Remove the NOT' : 'Turn the condition into its opposite'} className="font-mono text-xs text-muted-foreground data-[state=on]:border-transparent data-[state=on]:bg-link-wash data-[state=on]:text-link">
    NOT
  </Toggle>
);

const NUMBER_OPERATORS: Operator[] = ['>', '<', '>=', '<=', '=', '!=', 'BETWEEN', 'NOT BETWEEN', 'IN', 'NOT IN'];
const TEXT_OPERATORS: Operator[] = ['=', '!=', 'IN', 'NOT IN'];

function LineEditor({ node, line, isNegated, fields, onChange, onRemove }: NodeProps & { line: Line }) {
  const field = line.left.type === 'field' ? fieldNamed(fields, line.left.name) : undefined;
  const isText = field?.type === 'text';
  const set = (changed: Line) => onChange(conditionOf(changed));
  const setRight = (i: number, value: Value) => set({ ...line, right: line.right.with(i, value) });
  const isList = line.operator.endsWith('IN');
  const addValue = (): Value => (isText ? { type: 'text', value: field.values?.find((value) => !line.right.some((taken) => taken.type === 'text' && taken.value === value)) ?? '' } : { type: 'number', value: 0 });

  return (
    <div className="flex flex-wrap items-start gap-2" data-testid="builder-line">
      {!isNegated && <NotButton on={false} onClick={() => onChange({ type: 'not', child: node })} />}
      <Operand
        label="Left side"
        value={line.left}
        fields={fields}
        allowText
        onChange={(left) => {
          const chosen = left.type === 'field' ? fieldNamed(fields, left.name) : undefined;
          set(chosen ? withField(line, chosen, isText) : { ...line, left });
        }}
      />
      <Select aria-label="Operator" value={line.operator} onChange={(event) => set(withOperator(line, event.target.value as Operator))} className="w-38">
        {(isText ? TEXT_OPERATORS : NUMBER_OPERATORS).map((operator) => (
          <option key={operator}>{operator}</option>
        ))}
      </Select>
      {line.right.map((value, i) => (
        <span key={i} className="flex flex-wrap items-start gap-2">
          {i > 0 && <span className="pt-1.5 text-[13px] text-ink-2">{isList ? 'or' : 'and'}</span>}
          {isText ? <TextValue field={field} value={value.type === 'text' ? value.value : ''} onChange={(text) => setRight(i, { type: 'text', value: text })} /> : <Operand label="Right side" value={value} fields={fields} onChange={(changed) => setRight(i, changed)} />}
          {isList && line.right.length > 1 && (
            <Button variant="ghost" className="-ml-1 px-1.5" aria-label={`Remove ${valueText(value)} from the list`} onClick={() => set({ ...line, right: line.right.toSpliced(i, 1) })}>
              <X aria-hidden />
            </Button>
          )}
        </span>
      ))}
      {isList && (
        <Button variant="ghost" onClick={() => set({ ...line, right: [...line.right, addValue()] })}>
          <Plus aria-hidden /> Value
        </Button>
      )}
      <Button variant="ghost" onClick={onRemove} aria-label="Remove the condition" className="ml-auto px-2">
        <X aria-hidden />
      </Button>
    </div>
  );
}

type Kind = 'field' | 'number' | 'formula';
const kindOf = (value: Value): Kind => (value.type === 'field' || value.type === 'number' ? value.type : 'formula');

/** What a side becomes when its kind is changed. */
function converted(value: Value, kind: Kind): Value {
  if (kind === 'number') return { type: 'number', value: 0 };
  if (kind === 'field') return { type: 'field', name: 'DMA 200' };
  const field: Value = value.type === 'field' ? value : { type: 'field', name: 'Avg Volume 20D' };
  return { type: 'arithmetic', operator: '*', left: { type: 'number', value: value.type === 'number' && value.value !== 0 ? value.value : 2 }, right: field };
}

function Operand({ label, value, fields, allowText, onChange }: { label: string; value: Value; fields: FieldInfo[]; allowText?: boolean; onChange: (value: Value) => void }) {
  const kind = kindOf(value);
  return (
    <span className="flex items-start">
      <Select aria-label={`${label}: kind`} value={kind} onChange={(event) => onChange(converted(value, event.target.value as Kind))} className="w-[5.5rem] [&_select]:rounded-r-none [&_select]:border-r-0 [&_select]:bg-hover [&_select]:text-ink-2">
        <option value="field">Field</option>
        <option value="number">Number</option>
        <option value="formula">Formula</option>
      </Select>
      {value.type === 'field' ? (
        <FieldButton label={label} name={value.name} fields={allowText ? fields : fields.filter((field) => field.type === 'number')} onChange={(name) => onChange({ type: 'field', name })} />
      ) : value.type === 'number' ? (
        <NumberInput label={label} value={value.value} onChange={(number) => onChange({ type: 'number', value: number })} />
      ) : (
        <FormulaInput label={label} value={valueText(value)} onChange={onChange} />
      )}
    </span>
  );
}

const joined = 'rounded-l-none';

function FieldButton({ label, name, fields, onChange }: { label: string; name: string; fields: FieldInfo[]; onChange: (name: string) => void }) {
  const [open, setOpen] = useState(false);
  const reason = fieldNamed(fields, name)?.unavailable_because;
  return (
    <Popover
      label={`${label}: choose a field`}
      open={open}
      onOpenChange={setOpen}
      trigger={
        <Button aria-label={`${label}: ${name}`} title={reason} className={cn(joined, 'px-2.5 font-normal', reason && 'text-warn')}>
          {name}
          {reason && ` (${reason})`}
          <ChevronDown aria-hidden className="text-ink-2" />
        </Button>
      }
    >
      <FieldList
        fields={fields}
        selected={[name]}
        onSelect={(chosen) => {
          setOpen(false);
          if (chosen !== name) onChange(chosen);
        }}
      />
    </Popover>
  );
}

const readNumber = (text: string): number | undefined => (/^\s*-?(\d+(\.\d*)?|\.\d+)\s*%?\s*$/.test(text) ? Number(text.replace('%', '')) : undefined);

/** Every number that can be read counts at once. What cannot, such as a lone minus sign, waits. */
function NumberInput({ label, value, onChange }: { label: string; value: number; onChange: (value: number) => void }) {
  const [typed, setTyped] = useState<string>();
  const shown = typed !== undefined && (readNumber(typed) === value || readNumber(typed) === undefined) ? typed : decimal(value);
  return (
    <Input
      inputMode="decimal"
      aria-label={label}
      aria-invalid={readNumber(shown) === undefined}
      value={shown}
      onChange={(event) => {
        setTyped(event.target.value);
        const number = readNumber(event.target.value);
        if (number !== undefined && number !== value) onChange(number);
      }}
      onBlur={() => setTyped(undefined)}
      className={cn(joined, 'w-24 text-right font-mono')}
    />
  );
}

/** Text that takes effect with Enter or when the box is left. */
function useCommitted(value: string, commit: (text: string) => void) {
  const [typed, setTyped] = useState<string>();
  const finish = () => {
    if (typed !== undefined && typed.trim() !== '' && typed.trim() !== value) commit(typed.trim());
    setTyped(undefined);
  };
  return {
    value: typed ?? value,
    onChange: (event: { target: { value: string } }) => setTyped(event.target.value),
    onBlur: finish,
    onKeyDown: (event: KeyboardEvent) => {
      if (event.key !== 'Enter') return;
      event.preventDefault(); // It would run the query as well.
      finish();
    },
  };
}

function FormulaInput({ label, value, onChange }: { label: string; value: string; onChange: (value: Value) => void }) {
  const [problem, setProblem] = useState<string>();
  const input = useCommitted(value, async (text) => {
    try {
      const { ast, errors } = await readFormula(text);
      if (ast?.type !== 'compare') return setProblem(errors[0]?.message ?? 'This is not a formula');
      setProblem(undefined);
      onChange(ast.left);
    } catch (error) {
      setProblem(errorsOf(error)[0]!.message);
    }
  });
  return (
    <span className="space-y-1">
      <Input aria-label={label} aria-invalid={problem !== undefined} {...input} className={cn(joined, 'w-56 font-mono')} />
      {problem && <span className="block max-w-56 text-xs text-bad">{problem}</span>}
    </span>
  );
}

function TextValue({ field, value, onChange }: { field: FieldInfo; value: string; onChange: (value: string) => void }) {
  const input = useCommitted(value, onChange);
  if (!field.values) return <Input aria-label={field.name} placeholder={field.name === 'Symbol' ? 'RELIANCE' : field.name} {...input} className="w-44" />;
  return (
    <Select aria-label={field.name} value={value} onChange={(event) => onChange(event.target.value)} className="w-64">
      {!field.values.includes(value) && <option value={value}>{value}</option>}
      {field.values.map((known) => (
        <option key={known} value={known}>
          {valueLabel(field.name, known)}
        </option>
      ))}
    </Select>
  );
}
