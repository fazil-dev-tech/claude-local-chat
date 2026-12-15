import * as React from 'react';
import * as ReactDOMClient from 'react-dom/client';

const w = globalThis as Record<string, unknown>;
w.__SANDBOX_REACT__ = React;
w.__SANDBOX_REACT_DOM__ = ReactDOMClient;
