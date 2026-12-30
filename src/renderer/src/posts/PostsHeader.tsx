import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, NavLink } from 'react-router-dom';

export function PostsHeader({ children }: { children?: ReactNode }): React.JSX.Element {
  const { t } = useTranslation();
  return (
    <>
      <header className="page-header">
        <h1>{t('nav.posts')}</h1>
        <div className="actions">
          {children}
          <Link className="button primary" to="/posts/new">
            {t('posts.new')}
          </Link>
        </div>
      </header>
      <nav className="tabs" aria-label={t('nav.posts')}>
        <NavLink to="/posts" end>
          {t('posts.tabPosts')}
        </NavLink>
        <NavLink to="/posts/status">{t('posts.tabStatus')}</NavLink>
        <NavLink to="/posts/stats">{t('stats.tab')}</NavLink>
      </nav>
    </>
  );
}
