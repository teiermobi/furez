import { Fragment, useState } from 'react';
import { Linking } from 'react-native';
import { FINDINGS, PHOTOGRAPHERS } from '../core/thanks';
import licences from '../generated/licences.json';
import { useStrings } from '../state/library';
import { Group, Passage, Row } from '../ui/Row';
import { Screen } from '../ui/Screen';
import { MARGIN } from '../ui/theme';
import { Txt } from '../ui/Txt';

export default function Thanks() {
  const t = useStrings();
  const [open, setOpen] = useState<string>();
  const heading = (text: string) => (
    <Txt
      kind="row"
      accessibilityRole="header"
      style={{ paddingHorizontal: MARGIN, paddingTop: 22, paddingBottom: 10 }}
    >
      {text}
    </Txt>
  );
  const link = ({ name, note, url }: { name: string; note: string; url?: string }) => (
    <Row
      key={name}
      label={name}
      value={note}
      leads={url !== undefined}
      onPress={url === undefined ? undefined : () => void Linking.openURL(url)}
    />
  );
  return (
    <Screen back title={t.thanks.title}>
      <Passage>{t.thanks.own}</Passage>
      {heading(t.thanks.findings)}
      <Passage>{t.thanks.findingsText}</Passage>
      <Group>{FINDINGS.map(link)}</Group>
      {heading(t.thanks.photos)}
      <Group>{PHOTOGRAPHERS.map((name) => link({ name, note: 'CC0' }))}</Group>
      {heading(t.thanks.contained)}
      <Group>
        {licences.packages.map(({ name, licence, text }) => (
          <Fragment key={name}>
            <Row
              label={name}
              value={licence}
              open={open === name}
              onPress={() => {
                setOpen(open === name ? undefined : name);
              }}
            />
            {open === name && <Passage>{licences.texts[text]}</Passage>}
          </Fragment>
        ))}
      </Group>
    </Screen>
  );
}
