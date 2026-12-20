import { useState } from "react";
import { toast } from "sonner";

const useFetch = (cb) => {
  const [data, setData] = useState(undefined);
  const [loading, setLoading] = useState(null);
  const [error, setError] = useState(null);

  const fn = async (...args) => {
    setLoading(true);
    setError(null);

    try {
      const response = await cb(...args);
      if (response && response.success === false) {
        // Server actions return failures as values: Next.js hides the message of thrown errors in production.
        const failure = new Error(response.error || "Something went wrong");
        setError(failure);
        toast.error(failure.message);
      } else {
        setData(response);
        setError(null);
        return response;
      }
    } catch (error) {
      setError(error);
      toast.error(error.message);
    } finally {
      setLoading(false);
    }
  };

  return { data, loading, error, fn, setData };
};

export default useFetch;
