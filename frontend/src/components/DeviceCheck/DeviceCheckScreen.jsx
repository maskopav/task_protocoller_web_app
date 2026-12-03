// src/components/DeviceCheck/DeviceCheckScreen.jsx
import { lazy, Suspense, useState } from 'react';
import { useTranslation, Trans } from 'react-i18next';
import TaskLayout from '../TaskLayout/TaskLayout';
import { SafeButton } from '../Shared/SafeButton';

// Fetched only once "No" is tapped, so phones never download it. If the
// fetch fails (connection lost), the link is shown as text instead.
const QRCode = lazy(() => import('qrcode.react')
  .then((m) => ({ default: m.QRCodeSVG }))
  .catch(() => ({ default: ({ value }) => <p>{value}</p> })));

// Shown on a computer or tablet in place of the first task (see
// ParticipantInterfacePage): "Are you really on a smartphone?" Yes continues,
// No shows a QR code of the participant's own link, which continues the same
// session on the phone.
export default function DeviceCheckScreen({ kind, token, onAnswer }) {
  const { t } = useTranslation('common');
  const [showQr, setShowQr] = useState(false);
  // This page's own address, so the link is right wherever the app is hosted
  const link = `${window.location.origin}${window.location.pathname}#/participant/${token}`;

  const answer = (onPhone) => {
    onAnswer(onPhone);
    if (!onPhone) setShowQr(true);
  };

  return (
    <TaskLayout
      className="device-check"
      instructions={showQr ? t('deviceCheck.scanQr') : <Trans i18nKey={`deviceCheck.${kind}`} ns="common" />}
      controls={showQr ? (
        <SafeButton className="btn-repeat" onClick={() => setShowQr(false)}>{t('buttons.back')}</SafeButton>
      ) : (
        <div className="button-group">
          <SafeButton className="btn-repeat" onClick={() => answer(false)}>{t('buttons.no')}</SafeButton>
          <SafeButton className="btn-next" onClick={() => answer(true)}>{t('buttons.yes')}</SafeButton>
        </div>
      )}
    >
      {showQr && (
        <Suspense fallback={null}>
          <QRCode value={link} size={200} marginSize={2} title={t('deviceCheck.qrLabel')} />
        </Suspense>
      )}
    </TaskLayout>
  );
}
