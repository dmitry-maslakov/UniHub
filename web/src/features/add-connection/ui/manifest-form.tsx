import {
  Alert,
  Button,
  Checkbox,
  Group,
  Select,
  Stack,
  Text,
  TextInput,
} from '@mantine/core';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { Schemas } from '@/shared/api';
import {
  answersOf,
  initialValues,
  problemsOf,
  type Answers,
  type Values,
} from '../lib/answers';

type Field = Schemas['FieldResponse'];

export interface FormShape {
  title: string;
  text: string | null;
  fields: readonly Field[];
}

const INPUT_MODE = { url: 'url', number: 'decimal', text: undefined } as const;

// One step of a connector's form, drawn from its manifest: a field is text,
// a URL, a number, a choice or a box, a secret one a password that is never
// filled in again. The connector's words (`text`, labels) are shown as
// text, never as markup. Answers go up once the required ones are there;
// the secrets are emptied the moment they're sent, whatever comes of it, so
// a refused one is typed again rather than kept here.
export function ManifestForm({
  form,
  submitLabel,
  pending,
  error,
  onSubmit,
  onCancel,
}: {
  form: FormShape;
  submitLabel: string;
  pending: boolean;
  // what the last send said, in place of the next step
  error?: ReactNode;
  onSubmit: (answers: Answers) => void;
  onCancel?: () => void;
}) {
  const { t } = useTranslation('connections');
  const { t: common } = useTranslation('common');
  const [values, setValues] = useState<Values>(() =>
    initialValues(form.fields),
  );
  const [tried, setTried] = useState(false);
  const problems = problemsOf(form.fields, values);

  const set = (key: string, value: string | boolean) =>
    setValues((current) => ({ ...current, [key]: value }));

  const submit = () => {
    setTried(true);
    if (Object.keys(problems).length) return;
    onSubmit(answersOf(form.fields, values));
    setValues((current) => ({
      ...current,
      ...Object.fromEntries(
        form.fields.filter((f) => f.secret).map((f) => [f.key, '']),
      ),
    }));
  };

  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <Stack gap="md">
        {form.text && (
          <Text size="sm" style={{ whiteSpace: 'pre-line' }}>
            {form.text}
          </Text>
        )}
        {form.fields.map((field) => {
          const problem = tried ? problems[field.key] : undefined;
          const props = {
            label: field.label,
            description: field.description ?? undefined,
            error: problem ? t(`field.${problem}`) : undefined,
            withAsterisk: field.required,
          };
          switch (field.type) {
            case 'boolean':
              return (
                <Checkbox
                  key={field.key}
                  label={field.label}
                  description={field.description ?? undefined}
                  checked={values[field.key] === true}
                  onChange={(event) =>
                    set(field.key, event.currentTarget.checked)
                  }
                />
              );
            case 'select':
              return (
                <Select
                  key={field.key}
                  {...props}
                  data={field.options}
                  value={(values[field.key] as string) || null}
                  onChange={(value) => set(field.key, value ?? '')}
                  allowDeselect={!field.required}
                />
              );
            default:
              return (
                <TextInput
                  key={field.key}
                  {...props}
                  type={field.secret ? 'password' : 'text'}
                  inputMode={INPUT_MODE[field.type]}
                  autoComplete={field.secret ? 'new-password' : 'off'}
                  spellCheck={false}
                  value={values[field.key] as string}
                  onChange={(event) =>
                    set(field.key, event.currentTarget.value)
                  }
                />
              );
          }
        })}
        {error && (
          <Alert color="red" role="alert">
            {error}
          </Alert>
        )}
        <Group gap="sm">
          <Button type="submit" loading={pending}>
            {submitLabel}
          </Button>
          {onCancel && (
            <Button variant="default" onClick={onCancel}>
              {common('action.cancel')}
            </Button>
          )}
        </Group>
      </Stack>
    </form>
  );
}
