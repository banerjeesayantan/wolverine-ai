"use client";

import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

// Display only: the series values are exact strings computed on the server.
export default function CashFlowChart({ series, currency }) {
  const data = series.map((s) => ({ month: s.month, Income: Number(s.income), Expenses: Number(s.expense) }));
  const fmt = (v) => new Intl.NumberFormat("en-US", { style: "currency", currency, maximumFractionDigits: 0 }).format(v);
  return (
    <div role="img" aria-label="Income and expenses for the last six months" className="h-64 w-full">
      <ResponsiveContainer>
        <BarChart data={data} margin={{ top: 4, right: 4, left: 4, bottom: 0 }}>
          <CartesianGrid stroke="#263041" vertical={false} />
          <XAxis dataKey="month" stroke="#8A96A8" tickLine={false} axisLine={{ stroke: "#263041" }} fontSize={12} />
          <YAxis stroke="#8A96A8" tickLine={false} axisLine={false} fontSize={12} tickFormatter={fmt} width={72} />
          <Tooltip formatter={(v) => fmt(v)} contentStyle={{ background: "#141A22", border: "1px solid #263041", borderRadius: 6, color: "#EDEFF3" }} cursor={{ fill: "#1B2330" }} />
          <Legend wrapperStyle={{ fontSize: 12, color: "#A9B3C2" }} />
          <Bar dataKey="Income" fill="#3FB68B" radius={[2, 2, 0, 0]} />
          <Bar dataKey="Expenses" fill="#E5736A" radius={[2, 2, 0, 0]} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
