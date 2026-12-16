import { APP_NAME } from '../../brand';
/**
 * The app version, so it is always clear which build is running. Inside the app it sits next to the name in the
 * header (`inline`); on the other screens (sign-in, setup) it is pinned at the top centre.
 */
export function Version({ inline = false }: { inline?: boolean }) {
  return <span className={inline ? 'app-version inline' : 'app-version'} title={`${APP_NAME} ${__APP_VERSION__}\nBuilt ${new Date(__APP_BUILT__).toLocaleString()}`}>{__APP_VERSION__}</span>;
}
