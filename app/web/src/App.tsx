import { Redirect, Route, Router, Switch } from 'wouter';
import { useHashLocation } from 'wouter/use-hash-location';
import { Shell, homeOf, ROLE_FALLBACK } from './components/Shell';
import { SessionProvider, useSession } from './lib/session';
import { SupplierDashboard } from './pages/supplier/Dashboard';
import { PermitWizard } from './pages/supplier/PermitWizard';
import { SupplierNotes } from './pages/supplier/Notes';
import { Report } from './pages/supplier/Report';
import { SupplierLedger } from './pages/supplier/LedgerPage';
import { MeasurePage } from './pages/supplier/Metrics';
import { NoteDetailPage } from './pages/NoteDetail';
import { AttestorQueue } from './pages/attestor/Queue';
import { Review } from './pages/attestor/Review';
import { VesselDesk } from './pages/attestor/Vessels';
import { AllNotes } from './pages/AllNotes';
import { AdvanceQueue } from './pages/operator/AdvanceQueue';
import { Bank } from './pages/operator/Bank';
import { Members } from './pages/operator/Members';
import { Settings } from './pages/operator/Settings';
import { PoolPage } from './pages/investor/Pool';
import { PublicOverview } from './pages/public/Overview';
import { VesselPage } from './pages/public/VesselPage';
import { DebtorPage } from './pages/public/DebtorPage';
import { RegistryPage } from './pages/public/Registry';
import { Empty } from './components/ui';
import { DemoScenePage } from './pages/demo/DemoScene';
import { Receivables } from './pages/supplier/Receivables';
import { Notices } from './pages/operator/Notices';
import { Unallocated } from './pages/operator/Unallocated';
import { WalletPage } from './pages/wallet/WalletPage';
import { ReceiptPasskeyPage } from './pages/captain/ReceiptPasskey';
import { FinancierAlerts } from './pages/financier/Alerts';

function Home() {
  const { role, roleId } = useSession();
  const kind = role?.kind ?? ROLE_FALLBACK.find((r) => r.id === roleId)?.kind;
  return <Redirect to={homeOf(kind)} replace />;
}

export function App() {
  return (
    <SessionProvider>
      <Router hook={useHashLocation}>
        <Shell>
          <Switch>
            <Route path="/" component={Home} />
            <Route path="/s" component={SupplierDashboard} />
            <Route path="/s/new" component={PermitWizard} />
            <Route path="/s/notes" component={SupplierNotes} />
            <Route path="/s/report" component={Report} />
            <Route path="/s/ledger" component={SupplierLedger} />
            <Route path="/s/receivables" component={Receivables} />
            <Route path="/notes/:fp">{(p) => <NoteDetailPage fp={p.fp} />}</Route>
            <Route path="/a" component={AttestorQueue} />
            <Route path="/a/review/:fp">{(p) => <Review fp={p.fp} />}</Route>
            <Route path="/a/vessels" component={VesselDesk} />
            <Route path="/a/notes">{() => <AllNotes title="모든 채권" />}</Route>
            <Route path="/o" component={AdvanceQueue} />
            <Route path="/o/bank" component={Bank} />
            <Route path="/o/notes">{() => <AllNotes title="채권 관리" operator />}</Route>
            <Route path="/o/members" component={Members} />
            <Route path="/o/settings" component={Settings} />
            <Route path="/o/measure" component={MeasurePage} />
            <Route path="/o/notices" component={Notices} />
            <Route path="/o/unallocated" component={Unallocated} />
            <Route path="/o/alerts" component={FinancierAlerts} />
            <Route path="/i" component={PoolPage} />
            <Route path="/p" component={PublicOverview} />
            <Route path="/p/vessels/:key">{(p) => <VesselPage vkey={p.key} />}</Route>
            <Route path="/demo" component={DemoScenePage} />
            <Route path="/p/debtors/:key">{(p) => <DebtorPage dkey={p.key} />}</Route>
            <Route path="/p/registry" component={RegistryPage} />
            <Route path="/wallet" component={WalletPage} />
            <Route path="/receipt/:fp">{(p) => <ReceiptPasskeyPage fp={p.fp} />}</Route>
            <Route><div className="page"><Empty title="없는 화면입니다">메뉴에서 다른 화면을 고르세요.</Empty></div></Route>
          </Switch>
        </Shell>
      </Router>
    </SessionProvider>
  );
}
